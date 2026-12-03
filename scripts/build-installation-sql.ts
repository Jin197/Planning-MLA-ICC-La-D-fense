/**
 * Assemble les quatre migrations en un seul fichier a coller dans le SQL
 * Editor de Supabase.
 *
 * Usage :
 *   npm run build:sql            regenere supabase/installation-complete.sql
 *   npm run build:sql -- --check echoue si le fichier n'est plus a jour
 *
 * Pourquoi ce fichier existe : `npm run migrate` est la bonne voie, mais il
 * demande une connexion directe a la base. Quand cette connexion n'est pas
 * disponible, un seul copier-coller doit suffire -- et surtout ne doit pas
 * obliger a coller quatre fichiers dans le bon ordre, ce qui est exactement
 * la erreur que personne ne remarque.
 *
 * Le `--check` tourne dans les tests : un fichier genere qui derive de sa
 * source est pire que pas de fichier du tout, parce qu'il installe un schema
 * perime en ayant l'air de fonctionner.
 */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";

const SOURCES = [
  { fichier: "0001_schema.sql", titre: "Tables, contraintes, index" },
  { fichier: "0002_rls.sql", titre: "Securite au niveau des lignes et privileges" },
  {
    fichier: "0003_operations.sql",
    titre: "Operations atomiques et declencheurs d'authentification",
  },
  { fichier: "0004_storage.sql", titre: "Bucket prive des visuels et ses politiques" },
] as const;

export const CHEMIN_SORTIE = join("supabase", "installation-complete.sql");

const EN_TETE = `-- ===========================================================================
-- Diapason - installation complete, en un seul passage
--
-- A coller dans Supabase > SQL Editor, puis Run. Une seule fois.
--
-- ATTENTION : ce script VIDE LE SCHEMA PUBLIC avant d'installer. Il est
-- ecrit pour un projet neuf, ou pour un projet qui ne contient qu'un
-- echafaudage abandonne.
--
-- Le garde-fou ci-dessous le verifie lui-meme et REFUSE de continuer si une
-- table contient ne serait-ce qu'une ligne. Vous ne pouvez donc pas perdre
-- de donnees avec ce script : au pire il s'arrete sans rien faire.
--
-- FICHIER GENERE depuis supabase/migrations/ par scripts/build-installation-sql.ts.
-- Ne pas modifier a la main : modifier les quatre fichiers d'origine, puis
-- \`npm run build:sql\`. Un test verifie que les deux restent synchrones.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Garde-fou : aucune donnee ne doit etre detruite
-- ---------------------------------------------------------------------------
do $garde$
declare
  t record;
  n bigint;
  peuplees text := '';
begin
  for t in
    select c.relname
    from pg_class c
    join pg_namespace ns on ns.oid = c.relnamespace
    where ns.nspname = 'public' and c.relkind = 'r'
  loop
    execute format('select count(*) from public.%I', t.relname) into n;
    if n > 0 then
      peuplees := peuplees || format('  %s : %s lignes%s', t.relname, n, chr(10));
    end if;
  end loop;

  if peuplees <> '' then
    raise exception
      'ARRET : des tables contiennent des donnees.%s%sRien n''a ete modifie. Sauvegardez avant de recommencer.',
      chr(10), peuplees;
  end if;

  raise notice 'Garde-fou : aucune table peuplee, installation autorisee.';
end
$garde$;

-- ---------------------------------------------------------------------------
-- Remise a zero du schema public
-- ---------------------------------------------------------------------------
drop schema public cascade;
create schema public;

-- Privileges d'un projet Supabase neuf, remis tels quels. Le \`drop\` ci-dessus
-- a efface les \`default privileges\` du projet : sans cette restauration, les
-- tables creees plus bas n'appartiennent a personne d'autre que postgres, et
-- le worker d'emails se heurte a un 42501 sur chaque lecture.
grant usage on schema public to postgres, anon, authenticated, service_role;
grant all on schema public to postgres;

alter default privileges in schema public
  grant all on tables to postgres, anon, authenticated, service_role;
alter default privileges in schema public
  grant all on sequences to postgres, anon, authenticated, service_role;
alter default privileges in schema public
  grant all on routines to postgres, anon, authenticated, service_role;

-- Ce que \`anon\` et \`authenticated\` recoivent ici leur sera retire par
-- 0002_rls.sql, qui ne leur rend que le strict necessaire.

`;

const PIED = `
-- ===========================================================================
-- Verifications. Lisez les trois resultats avant de considerer que c'est
-- fait : une installation a moitie passee ressemble a une installation
-- reussie jusqu'au premier utilisateur.
-- ===========================================================================

-- 1. Chaque table doit afficher rls = true. Une seule a false, et elle est
--    lisible par la cle publique, qui est publique par construction.
select
  c.relname as table_name,
  c.relrowsecurity as rls,
  (select count(*) from pg_policies p
    where p.schemaname = 'public' and p.tablename = c.relname) as politiques
from pg_class c
join pg_namespace ns on ns.oid = c.relnamespace
where ns.nspname = 'public' and c.relkind = 'r'
order by c.relrowsecurity, c.relname;

-- 2. Les deux declencheurs doivent etre la. Sans eux, une inscription ne
--    cree aucun profil et l'application ne marche pas du tout.
select tgname as declencheur
from pg_trigger
where tgname like 'diapason_on_auth_user%'
order by tgname;

-- 3. Le bucket doit exister et est_public doit valoir false.
select id, public as est_public, file_size_limit
from storage.buckets
where id = 'visuels';
`;

/** Assemble le contenu attendu. Pure : les tests l'appellent directement. */
export function construireSql(racine = process.cwd()): string {
  const morceaux: string[] = [EN_TETE];
  for (const { fichier, titre } of SOURCES) {
    const sql = readFileSync(
      join(racine, "supabase", "migrations", fichier),
      "utf8",
    );
    morceaux.push(
      "\n-- ###########################################################################\n" +
        `-- ${titre}\n` +
        `-- source : supabase/migrations/${fichier}\n` +
        "-- ###########################################################################\n\n",
    );
    morceaux.push(`${sql.replace(/\s+$/, "")}\n`);
  }
  morceaux.push(PIED);
  return morceaux.join("");
}

function main(): void {
  const attendu = construireSql();
  const chemin = join(process.cwd(), CHEMIN_SORTIE);

  if (process.argv.includes("--check")) {
    const actuel = existsSync(chemin) ? readFileSync(chemin, "utf8") : null;
    if (actuel === attendu) {
      console.log(`${CHEMIN_SORTIE} est a jour.`);
      return;
    }
    console.error(
      `${CHEMIN_SORTIE} n'est plus a jour avec supabase/migrations/.\n` +
        "Lancez `npm run build:sql`.",
    );
    process.exit(1);
  }

  // `\n` explicite : le fichier est colle dans un navigateur, les retours
  // Windows y ajouteraient un caractere invisible par ligne.
  writeFileSync(chemin, attendu, { encoding: "utf8" });
  const lignes = attendu.split("\n").length;
  console.log(
    `${CHEMIN_SORTIE} : ${lignes} lignes, ${Buffer.byteLength(attendu)} octets.`,
  );
}

// Ne s'execute pas a l'import : les tests importent `construireSql`.
if (process.argv[1]?.includes("build-installation-sql")) main();
