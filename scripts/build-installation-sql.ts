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
export const CHEMIN_CORRECTIF = join("supabase", "correctif.sql");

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

const EN_TETE_CORRECTIF = `-- ===========================================================================
-- Diapason - correctif, pour une base DEJA installee
--
-- A coller dans Supabase > SQL Editor, puis Run.
--
-- Ce fichier ne touche AUCUNE donnee : il ne cree ni ne supprime aucune
-- table, aucune ligne. Il remplace des fonctions et des privileges, et il
-- peut etre relance autant de fois que voulu.
--
-- Il sert quand une fonction a ete corrigee apres l'installation. Relancer
-- installation-complete.sql n'est pas une option : son garde-fou refuse de
-- s'executer des que la base contient des donnees -- c'est tout son role.
--
-- FICHIER GENERE depuis supabase/migrations/ par scripts/build-installation-sql.ts.
-- Ne pas modifier a la main : modifier les fichiers d'origine, puis
-- \`npm run build:sql\`. Un test verifie que les deux restent synchrones.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- Privileges du role de service
--
-- \`drop schema public cascade\` efface les \`default privileges\` du projet.
-- Une base installee avant le 3 decembre 2026 laisse donc le worker d'emails
-- sur un 42501 a chaque lecture, sans aucune autre trace.
-- ---------------------------------------------------------------------------
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all routines in schema public to service_role;

alter default privileges in schema public
  grant all on tables to postgres, anon, authenticated, service_role;
alter default privileges in schema public
  grant all on sequences to postgres, anon, authenticated, service_role;
alter default privileges in schema public
  grant all on routines to postgres, anon, authenticated, service_role;

`;

const PIED_CORRECTIF = `
-- ===========================================================================
-- Verification. Lisez le resultat avant de considerer que c'est fait.
--   tables_lisibles  doit valoir 34
--   fonctions        doit valoir 11
--   declencheurs     doit valoir 2
-- ===========================================================================
select
  (select count(*) from information_schema.role_table_grants
     where grantee = 'service_role'
       and table_schema = 'public'
       and privilege_type = 'SELECT')               as tables_lisibles,
  (select count(*) from pg_proc p
     join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proname in (
        'diapason_seed_template', 'create_community_with_admin',
        'accept_join_request', 'change_membership_role', 'revoke_membership',
        'publish_event', 'unaccent_safe', 'diapason_handle_new_user',
        'diapason_sync_email_confirmation', 'diapason_is_active_member',
        'diapason_is_active_admin'
      ))                                            as fonctions,
  (select count(*) from pg_trigger
    where tgname like 'diapason_on_auth_user%')     as declencheurs,
  (select count(*) from profiles)                   as profils,
  (select count(*) from communities)                as communautes;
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

/**
 * Le correctif ne reprend que ce qui peut etre rejoue sans toucher aux
 * donnees : les privileges, et les fonctions et declencheurs de
 * 0003_operations.sql, qui sont tous en `create or replace` / `drop ... if
 * exists`. Ni le schema, ni les politiques, ni le bucket n'y figurent : les
 * rejouer demanderait de defaire ce qui existe.
 */
export function construireCorrectif(racine = process.cwd()): string {
  const sql = readFileSync(
    join(racine, "supabase", "migrations", "0003_operations.sql"),
    "utf8",
  );
  return (
    EN_TETE_CORRECTIF +
    "\n-- ###########################################################################\n" +
    "-- Fonctions, declencheurs et droits d'execution\n" +
    "-- source : supabase/migrations/0003_operations.sql\n" +
    "-- ###########################################################################\n\n" +
    `${sql.replace(/\s+$/, "")}\n` +
    PIED_CORRECTIF
  );
}

function main(): void {
  const sorties = [
    { chemin: CHEMIN_SORTIE, contenu: construireSql() },
    { chemin: CHEMIN_CORRECTIF, contenu: construireCorrectif() },
  ];

  if (process.argv.includes("--check")) {
    const perimes = sorties.filter(({ chemin, contenu }) => {
      const absolu = join(process.cwd(), chemin);
      return (existsSync(absolu) ? readFileSync(absolu, "utf8") : null) !== contenu;
    });
    if (perimes.length === 0) {
      console.log(`${sorties.map((s) => s.chemin).join(", ")} : a jour.`);
      return;
    }
    console.error(
      `${perimes.map((s) => s.chemin).join(", ")} n'est plus a jour avec ` +
        "supabase/migrations/.\nLancez `npm run build:sql`.",
    );
    process.exit(1);
  }

  for (const { chemin, contenu } of sorties) {
    // `\n` explicite : le fichier est colle dans un navigateur, les retours
    // Windows y ajouteraient un caractere invisible par ligne.
    writeFileSync(join(process.cwd(), chemin), contenu, { encoding: "utf8" });
    console.log(
      `${chemin} : ${contenu.split("\n").length} lignes, ` +
        `${Buffer.byteLength(contenu)} octets.`,
    );
  }
}

// Ne s'execute pas a l'import : les tests importent `construireSql`.
if (process.argv[1]?.includes("build-installation-sql")) main();
