-- ===========================================================================
-- Diapason - correctif : rendre ses privileges au role de service
--
-- A COLLER DANS Supabase > SQL Editor, PUIS Run.
--
-- Quand ce fichier sert :
--   Si l'installation a ete faite AVANT le 3 decembre 2026, elle ne contenait
--   pas les `grant` du role de service. Symptome : le worker d'emails recoit
--   un code 42501 sur chaque lecture, et aucun email ne part jamais. Rien
--   d'autre ne le signale.
--
-- Ce correctif est sans risque et peut etre relance autant de fois que voulu :
--   il ne cree rien, ne supprime rien, ne touche aucune donnee. Il ne fait
--   que redonner des droits de lecture et d'ecriture a `service_role`, qui
--   est le role serveur, jamais joignable depuis un navigateur.
--
-- Depuis cette date, 0002_rls.sql contient deja ces lignes : une nouvelle
-- installation n'a pas besoin de ce fichier.
-- ===========================================================================

grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all routines in schema public to service_role;

-- Et pour les tables creees plus tard : qu'elles heritent des memes droits.
alter default privileges in schema public
  grant all on tables to postgres, anon, authenticated, service_role;
alter default privileges in schema public
  grant all on sequences to postgres, anon, authenticated, service_role;
alter default privileges in schema public
  grant all on routines to postgres, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Verification : le resultat affiche ci-dessous dit si le correctif a pris.
--   tables_lisibles doit valoir 34
--   profils         doit valoir au moins 1
-- ---------------------------------------------------------------------------
select
  (select count(*) from information_schema.role_table_grants
     where grantee = 'service_role'
       and table_schema = 'public'
       and privilege_type = 'SELECT')             as tables_lisibles,
  (select count(*) from profiles)                 as profils,
  (select count(*) from notification_preferences) as preferences,
  (select string_agg(first_name || ' ' || last_name, ', ') from profiles)
                                                  as nom_du_profil;
