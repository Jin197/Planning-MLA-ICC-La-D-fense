/**
 * Applique les migrations Supabase depuis ce poste.
 *
 * Usage :
 *   npm run migrate              inspecte et applique les migrations
 *   npm run migrate -- --plan    inspecte seulement, n'ecrit rien
 *   npm run migrate -- --reset   vide d'abord le schema public (destructif)
 *
 * Pourquoi un script plutot que des copier-coller dans le SQL Editor : les
 * quatre fichiers doivent passer dans l'ordre, chacun dans sa propre
 * transaction, et il faut verifier apres coup que RLS est bien active partout.
 * Fait a la main, l'une de ces trois choses finit par etre oubliee.
 *
 * La connexion vient de `SUPABASE_DB_URL` dans `.env.local`, qui n'est jamais
 * commite. Rien n'est jamais ecrit dans la sortie qui contienne le mot de
 * passe.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";

const MIGRATIONS = [
  "0001_schema.sql",
  "0002_rls.sql",
  "0003_operations.sql",
  "0004_storage.sql",
] as const;

/** Lit `.env.local` sans dependance : le format est trivial et connu. */
function chargerEnvLocal(): void {
  const chemin = join(process.cwd(), ".env.local");
  if (!existsSync(chemin)) return;
  for (const ligne of readFileSync(chemin, "utf8").split(/\r?\n/)) {
    const nette = ligne.trim();
    if (!nette || nette.startsWith("#")) continue;
    const egal = nette.indexOf("=");
    if (egal === -1) continue;
    const cle = nette.slice(0, egal).trim();
    // Les guillemets sont tolerés : un copier-coller en ramene souvent.
    const valeur = nette.slice(egal + 1).trim().replace(/^(['"])(.*)\1$/, "$2");
    // Une valeur vide ne doit pas bloquer une valeur reelle declaree plus
    // loin : sinon une ligne ajoutee en fin de fichier serait ignoree sans
    // que rien ne le dise.
    if (valeur !== "" || !process.env[cle]) process.env[cle] = valeur;
  }
}

/** Masque le mot de passe : cette chaine finit dans les journaux. */
function sansSecret(url: string): string {
  return url.replace(/:\/\/([^:]+):[^@]*@/, "://$1:***@");
}

interface Inventaire {
  tables: { nom: string; rls: boolean; lignes: number }[];
  types: string[];
  fonctions: string[];
}

async function inventorier(client: Client): Promise<Inventaire> {
  const tables = await client.query<{ nom: string; rls: boolean }>(`
    select c.relname as nom, c.relrowsecurity as rls
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r'
    order by c.relname
  `);

  const avecComptes: Inventaire["tables"] = [];
  for (const { nom, rls } of tables.rows) {
    // `nom` vient de pg_class, pas d'une entree utilisateur, mais on le cite
    // quand meme : une table nommee avec des guillemets casserait la requete.
    const compte = await client.query<{ n: string }>(
      `select count(*)::text as n from public.${JSON.stringify(nom)}`,
    );
    avecComptes.push({ nom, rls, lignes: Number(compte.rows[0]?.n ?? "0") });
  }

  const types = await client.query<{ nom: string }>(`
    select t.typname as nom
    from pg_type t
    join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public' and t.typtype = 'e'
    order by t.typname
  `);

  const fonctions = await client.query<{ nom: string }>(`
    select p.proname as nom
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
    order by p.proname
  `);

  return {
    tables: avecComptes,
    types: types.rows.map((r) => r.nom),
    fonctions: fonctions.rows.map((r) => r.nom),
  };
}

function afficherInventaire(titre: string, inv: Inventaire): void {
  console.log(`\n--- ${titre} ---`);
  if (inv.tables.length === 0) {
    console.log("  aucune table dans le schema public");
  } else {
    console.log(`  ${inv.tables.length} tables :`);
    for (const t of inv.tables) {
      const alerte = t.rls ? "" : "   <-- RLS DESACTIVE";
      console.log(
        `    ${t.nom.padEnd(32)} ${String(t.lignes).padStart(6)} lignes${alerte}`,
      );
    }
  }
  if (inv.types.length > 0) console.log(`  types enumeres : ${inv.types.length}`);
  if (inv.fonctions.length > 0) console.log(`  fonctions : ${inv.fonctions.length}`);
}

/**
 * Vide le schema public. Destructif, et volontairement derriere un drapeau.
 * Refuse de tourner si une table contient des lignes : une base vide est un
 * echafaudage qu'on remplace, une base peuplee est un travail qu'on perdrait.
 */
async function reinitialiser(client: Client, inv: Inventaire): Promise<void> {
  const peuplees = inv.tables.filter((t) => t.lignes > 0);
  if (peuplees.length > 0) {
    console.error(
      "\nREFUS : ces tables contiennent des donnees.\n" +
        peuplees.map((t) => `  ${t.nom} : ${t.lignes} lignes`).join("\n") +
        "\n\nRien n'a ete supprime. Sauvegardez, ou supprimez-les vous-meme en\n" +
        "sachant ce que vous perdez.",
    );
    process.exit(1);
  }

  console.log("\n--- Remise a zero du schema public ---");
  console.log(`  ${inv.tables.length} tables vides, ${inv.types.length} types`);
  await client.query("drop schema public cascade");
  await client.query("create schema public");
  // Privileges par defaut d'un projet Supabase, remis tels quels.
  await client.query("grant usage on schema public to anon, authenticated, service_role");
  await client.query("grant all on schema public to postgres");
  console.log("  schema public recree, vide");
}

async function appliquer(client: Client): Promise<void> {
  for (const fichier of MIGRATIONS) {
    const chemin = join(process.cwd(), "supabase", "migrations", fichier);
    const sql = readFileSync(chemin, "utf8");
    process.stdout.write(`  ${fichier.padEnd(24)} `);
    try {
      // Une transaction par fichier : un echec laisse la base dans l'etat
      // ou le fichier precedent l'avait mise, jamais a moitie applique.
      await client.query("begin");
      await client.query(sql);
      await client.query("commit");
      console.log("OK");
    } catch (error) {
      await client.query("rollback");
      console.log("ECHEC");
      const e = error as { message?: string; position?: string; hint?: string };
      console.error(`\n  ${e.message ?? String(error)}`);
      if (e.hint) console.error(`  indice : ${e.hint}`);
      if (e.position) {
        // Le numero de ligne est plus utile que la position en caracteres.
        const avant = sql.slice(0, Number(e.position));
        console.error(`  ligne ${avant.split("\n").length} de ${fichier}`);
      }
      console.error(
        "\n  Ce fichier a ete annule. Les precedents sont appliques.",
      );
      process.exit(1);
    }
  }
}

async function verifier(client: Client): Promise<boolean> {
  console.log("\n--- Verifications ---");
  let tout = true;

  const sansRls = await client.query<{ nom: string }>(`
    select c.relname as nom
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity
  `);
  if (sansRls.rows.length === 0) {
    console.log("  RLS active sur toutes les tables           OK");
  } else {
    console.log(
      `  RLS DESACTIVE sur : ${sansRls.rows.map((r) => r.nom).join(", ")}`,
    );
    console.log(
      "    Ces tables sont lisibles par la cle publique, qui est publique.",
    );
    tout = false;
  }

  const politiques = await client.query<{ n: string }>(
    `select count(*)::text as n from pg_policies where schemaname = 'public'`,
  );
  console.log(`  politiques RLS                             ${politiques.rows[0]?.n}`);

  const declencheurs = await client.query<{ nom: string }>(`
    select tgname as nom from pg_trigger
    where tgname like 'diapason_on_auth_user%'
    order by tgname
  `);
  if (declencheurs.rows.length === 2) {
    console.log("  declencheurs sur auth.users                OK (2)");
  } else {
    console.log(
      `  declencheurs sur auth.users : ${declencheurs.rows.length} au lieu de 2`,
    );
    console.log(
      "    Sans eux, une inscription ne cree aucun profil et rien ne marche.",
    );
    tout = false;
  }

  const bucket = await client.query<{ id: string; public: boolean }>(
    `select id, public from storage.buckets where id = 'visuels'`,
  );
  const b = bucket.rows[0];
  if (b && !b.public) {
    console.log("  bucket « visuels » prive                   OK");
  } else if (b?.public) {
    console.log("  bucket « visuels » est PUBLIC              a corriger");
    tout = false;
  } else {
    console.log("  bucket « visuels » absent");
    tout = false;
  }

  const fonctions = await client.query<{ n: string }>(`
    select count(*)::text as n from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname like 'diapason_%'
  `);
  console.log(`  fonctions diapason_*                       ${fonctions.rows[0]?.n}`);

  return tout;
}

async function main(): Promise<void> {
  chargerEnvLocal();

  const url = process.env.SUPABASE_DB_URL;
  if (!url) {
    console.error(
      "SUPABASE_DB_URL est vide dans .env.local.\n\n" +
        "Supabase > Project Settings > Database > Connection string > URI,\n" +
        "variante « Session pooler », en remplacant [YOUR-PASSWORD] par le mot\n" +
        "de passe de la base.\n\n" +
        "Elle ne sert qu'a ce script : ni Vercel ni l'application n'en ont besoin.",
    );
    process.exit(1);
  }

  const plan = process.argv.includes("--plan");
  const reset = process.argv.includes("--reset");

  console.log(`Connexion : ${sansSecret(url)}`);
  const client = new Client({
    connectionString: url,
    // Supabase impose TLS ; le certificat du pooler n'est pas dans le magasin
    // par defaut de Node, d'ou cette tolerance, limitee a cette connexion
    // d'administration depuis ce poste.
    ssl: { rejectUnauthorized: false },
    statement_timeout: 120_000,
  });
  await client.connect();

  try {
    const avant = await inventorier(client);
    afficherInventaire("Etat actuel", avant);

    if (plan) {
      console.log("\n--plan : rien n'a ete ecrit.");
      console.log(`Seraient appliquees, dans l'ordre : ${MIGRATIONS.join(", ")}`);
      return;
    }

    if (reset) await reinitialiser(client, avant);

    console.log("\n--- Application des migrations ---");
    await appliquer(client);

    const apres = await inventorier(client);
    afficherInventaire("Etat final", apres);

    const bon = await verifier(client);
    console.log(
      bon
        ? "\nTout est en place. Passez DIAPASON_DATA_ADAPTER=supabase dans .env.local."
        : "\nDes verifications ont echoue : voir ci-dessus avant d'aller plus loin.",
    );
    if (!bon) process.exit(1);
  } finally {
    await client.end();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
