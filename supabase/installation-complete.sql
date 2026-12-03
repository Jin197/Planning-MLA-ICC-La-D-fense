-- ===========================================================================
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
-- `npm run build:sql`. Un test verifie que les deux restent synchrones.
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

-- Privileges d'un projet Supabase neuf, remis tels quels. Le `drop` ci-dessus
-- a efface les `default privileges` du projet : sans cette restauration, les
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

-- Ce que `anon` et `authenticated` recoivent ici leur sera retire par
-- 0002_rls.sql, qui ne leur rend que le strict necessaire.


-- ###########################################################################
-- Tables, contraintes, index
-- source : supabase/migrations/0001_schema.sql
-- ###########################################################################

-- ---------------------------------------------------------------------------
-- Diapason - schema relationnel
--
-- Les colonnes sont en snake_case ; l'adaptateur applicatif fait la
-- conversion depuis les noms camelCase du code.
--
-- Les identifiants d'authentification ne sont pas stockes ici : avec cet
-- adaptateur, Supabase Auth detient les mots de passe. La table
-- `account_secrets` de l'adaptateur de demonstration n'a donc pas
-- d'equivalent en base.
-- ---------------------------------------------------------------------------

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------

create type community_type as enum (
  'MLA', 'ACCUEIL', 'SONORISATION', 'INTEGRATION', 'AUTRE'
);
create type membership_role as enum ('admin', 'membre');
create type membership_status as enum ('active', 'revoked');
create type join_request_status as enum (
  'en_attente', 'acceptee', 'refusee', 'annulee'
);
create type onboarding_choice as enum ('responsable', 'membre');
create type template_field_kind as enum (
  'texte', 'texte_long', 'lieu', 'creneau_horaire', 'dress_code',
  'repetition_lieu', 'repetition_horaire', 'poste'
);
create type event_state as enum (
  'brouillon', 'collecte', 'publie', 'annule', 'archive'
);
create type assignment_state as enum (
  'a_confirmer', 'confirmee', 'a_remplacer', 'retiree'
);
create type availability_answer as enum ('disponible', 'indisponible');
create type subscription_scope as enum ('toute_la_communaute', 'mes_evenements');
create type outbox_state as enum (
  'enregistre', 'pris_en_charge', 'livre', 'echec', 'abandonne'
);
create type import_job_state as enum (
  'charge', 'analyse', 'previsualise', 'valide', 'importe', 'echec'
);
create type import_row_kind as enum (
  'personne', 'disponibilite', 'affectation', 'chant', 'dress_code',
  'repetition', 'creneau', 'anomalie'
);
create type imported_person_status as enum (
  'a_rapprocher', 'lie', 'nouveau', 'ignore'
);

-- ---------------------------------------------------------------------------
-- Profils
-- ---------------------------------------------------------------------------

create table profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null unique,
  first_name text not null check (length(trim(first_name)) > 0),
  last_name text not null check (length(trim(last_name)) > 0),
  -- Information de profil : n'accorde aucune adhesion ni aucun droit.
  declared_ministry text not null default '',
  description text,
  -- Oriente l'accueil, ne confere aucun role administratif.
  onboarding_choice onboarding_choice not null default 'membre',
  email_verified_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Communautes et adhesions
-- ---------------------------------------------------------------------------

create table communities (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null check (length(trim(name)) > 0),
  type community_type not null,
  other_label text,
  description text not null default '',
  -- Nom d'affichage : n'accorde aucune permission a un autre compte.
  displayed_leader_name text not null default '',
  created_by uuid not null references profiles (id),
  timezone text not null default 'Europe/Paris',
  created_at timestamptz not null default now(),
  constraint other_label_only_for_autre check (
    type = 'AUTRE' or other_label is null
  )
);

create table community_memberships (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  user_id uuid not null references profiles (id) on delete cascade,
  role membership_role not null default 'membre',
  status membership_status not null default 'active',
  joined_at timestamptz not null default now(),
  revoked_at timestamptz,
  -- Une seule adhesion par personne et par communaute.
  unique (community_id, user_id),
  -- Referencee par les cles etrangeres composites de membership_skills,
  -- event_team_members et assignments. Declaree ici et non par un `alter`
  -- plus loin : une contrainte ajoutee apres la table qui la reference fait
  -- echouer la migration (42830), et l'erreur ne se voit qu'a l'execution.
  unique (id, community_id)
);

create index community_memberships_by_user on community_memberships (user_id, status);
create index community_memberships_by_community
  on community_memberships (community_id, status, role);

create table join_requests (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  user_id uuid not null references profiles (id) on delete cascade,
  message text,
  status join_request_status not null default 'en_attente',
  decided_by uuid references profiles (id),
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now()
);

-- Une seule demande en attente a la fois, meme en cas de double soumission.
create unique index join_requests_single_pending
  on join_requests (community_id, user_id)
  where status = 'en_attente';

create index join_requests_by_community on join_requests (community_id, status);

-- ---------------------------------------------------------------------------
-- Competences et equipes
-- ---------------------------------------------------------------------------

create table skills (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  label text not null check (length(trim(label)) > 0),
  unique (community_id, label),
  -- Referencee par membership_skills, cree juste apres.
  unique (id, community_id)
);

create table membership_skills (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  membership_id uuid not null,
  skill_id uuid not null,
  unique (membership_id, skill_id),
  -- Cles composites : un lien ne peut pas traverser deux communautes.
  foreign key (membership_id, community_id)
    references community_memberships (id, community_id) on delete cascade,
  foreign key (skill_id, community_id)
    references skills (id, community_id) on delete cascade
);

-- Les equipes n'apparaissent pas ici : elles appartiennent a un evenement
-- (voir event_teams). Une communaute n'a pas de liste d'equipes durables.

-- ---------------------------------------------------------------------------
-- Modeles de planning
-- ---------------------------------------------------------------------------

create table planning_templates (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  name text not null,
  version integer not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, community_id)
);

-- Un seul modele actif par communaute.
create unique index planning_templates_one_per_community
  on planning_templates (community_id);

create table template_fields (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  template_id uuid not null,
  kind template_field_kind not null,
  label text not null check (length(trim(label)) > 0),
  "order" integer not null default 1,
  -- Seul un champ de type poste peut recevoir des affectations.
  assignable boolean not null default false,
  min_required integer not null default 0 check (min_required >= 0),
  multiple boolean not null default true,
  allows_detail boolean not null default false,
  required boolean not null default false,
  archived_at timestamptz,
  constraint assignable_only_poste check (
    (kind = 'poste' and assignable) or (kind <> 'poste' and not assignable)
  ),
  foreign key (template_id, community_id)
    references planning_templates (id, community_id) on delete cascade
);

create index template_fields_by_template on template_fields (template_id, "order");

-- ---------------------------------------------------------------------------
-- Evenements, creneaux, plans, postes, affectations
-- ---------------------------------------------------------------------------

-- L'admin nomme l'evenement librement et le decrit. Il porte toujours son
-- propre horaire : les sous-evenements (event_sessions) sont facultatifs, et
-- c'est cet horaire qui sert de reference quand il n'y en a aucun.
create table events (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  description text not null default '',
  state event_state not null default 'brouillon',
  timezone text not null default 'Europe/Paris',
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  location_name text not null default '',
  location_address text not null default '',
  -- Horaire encore a definir : bloque la publication.
  schedule_provisional boolean not null default false,
  constraint event_end_after_start check (ends_at > starts_at),
  -- Verrou optimiste : toute ecriture compare cette version.
  version integer not null default 1 check (version > 0),
  published_version integer not null default 0 check (published_version >= 0),
  response_deadline timestamptz,
  published_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  archived_at timestamptz,
  created_by uuid not null references profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, community_id)
);

create index events_by_community on events (community_id, state);
create index events_by_start on events (community_id, starts_at);

-- Sous-evenements : zero, un ou plusieurs par evenement (« Culte 1 »,
-- « Culte 2 »...). Chacun a son horaire et son lieu.
create table event_sessions (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  event_id uuid not null,
  label text not null check (length(trim(label)) > 0),
  ordinal integer not null check (ordinal > 0),
  -- Instants UTC ; le fuseau de rendu vient de events.timezone.
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  location_name text not null default '',
  location_address text not null default '',
  -- Horaire encore a definir : bloque la publication.
  schedule_provisional boolean not null default false,
  constraint session_end_after_start check (ends_at > starts_at),
  unique (id, community_id),
  foreign key (event_id, community_id)
    references events (id, community_id) on delete cascade
);

create index event_sessions_by_event on event_sessions (event_id, ordinal);
create index event_sessions_by_start on event_sessions (community_id, starts_at);

-- Equipes creees dans un evenement, en nombre libre. Elles disparaissent
-- avec lui : rien n'est reutilise d'un evenement au suivant.
create table event_teams (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  event_id uuid not null,
  name text not null check (length(trim(name)) > 0),
  "order" integer not null default 1,
  unique (event_id, name),
  unique (id, community_id),
  foreign key (event_id, community_id)
    references events (id, community_id) on delete cascade
);

create index event_teams_by_event on event_teams (event_id, "order");

create table event_team_members (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  team_id uuid not null,
  membership_id uuid not null,
  unique (team_id, membership_id),
  foreign key (team_id, community_id)
    references event_teams (id, community_id) on delete cascade,
  foreign key (membership_id, community_id)
    references community_memberships (id, community_id) on delete cascade
);

-- Rattachement d'une equipe, et feuille de postes correspondante.
-- `session_id` null signifie « toute la duree de l'evenement » ; sinon le
-- rattachement vise un sous-evenement precis.
create table event_plans (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  event_id uuid not null,
  session_id uuid,
  team_id uuid not null,
  template_version integer not null default 1,
  created_at timestamptz not null default now(),
  unique (id, community_id),
  foreign key (event_id, community_id)
    references events (id, community_id) on delete cascade,
  foreign key (session_id, community_id)
    references event_sessions (id, community_id) on delete cascade,
  foreign key (team_id, community_id)
    references event_teams (id, community_id) on delete cascade
);

-- Un rattachement par equipe et par sous-evenement ; et au plus un
-- rattachement « tout l'evenement » par equipe. Les index partiels sont
-- necessaires parce qu'en SQL deux null ne sont pas egaux.
create unique index event_plans_one_per_team_session
  on event_plans (team_id, session_id)
  where session_id is not null;

create unique index event_plans_one_per_team_event
  on event_plans (team_id)
  where session_id is null;

create index event_plans_by_event on event_plans (event_id);

create table event_role_slots (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  plan_id uuid not null,
  -- Identifiant stable du champ d'origine : renommer le modele ne casse rien.
  template_field_id uuid,
  -- Instantane du libelle au moment de la copie.
  label text not null check (length(trim(label)) > 0),
  "order" integer not null default 1,
  min_required integer not null default 0 check (min_required >= 0),
  multiple boolean not null default true,
  allows_detail boolean not null default false,
  enabled boolean not null default true,
  unique (id, community_id),
  foreign key (plan_id, community_id)
    references event_plans (id, community_id) on delete cascade
);

create index event_role_slots_by_plan on event_role_slots (plan_id, "order");

create table assignments (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  plan_id uuid not null,
  slot_id uuid not null,
  membership_id uuid not null,
  state assignment_state not null default 'a_confirmer',
  detail text,
  -- Exceptions tracees : type, motif, auteur, horodatage.
  exceptions jsonb not null default '[]'::jsonb,
  member_note text,
  created_by uuid not null references profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (plan_id, community_id)
    references event_plans (id, community_id) on delete cascade,
  foreign key (slot_id, community_id)
    references event_role_slots (id, community_id) on delete cascade,
  foreign key (membership_id, community_id)
    references community_memberships (id, community_id) on delete restrict
);

-- Pas de double affectation active de la meme personne au meme poste. Une
-- affectation retiree reste en base pour l'historique.
create unique index assignments_no_active_duplicate
  on assignments (slot_id, membership_id)
  where state <> 'retiree';

create index assignments_by_membership on assignments (membership_id, state);
create index assignments_by_plan on assignments (plan_id);

-- ---------------------------------------------------------------------------
-- Disponibilites
-- ---------------------------------------------------------------------------

-- Une reponse porte sur un sous-evenement quand l'evenement en a, et sur
-- l'evenement lui-meme sinon (`session_id` null).
create table availabilities (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  event_id uuid not null,
  session_id uuid,
  membership_id uuid not null,
  answer availability_answer not null,
  -- Les horaires ont change apres la reponse.
  needs_reconfirmation boolean not null default false,
  answered_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, community_id),
  foreign key (event_id, community_id)
    references events (id, community_id) on delete cascade,
  foreign key (session_id, community_id)
    references event_sessions (id, community_id) on delete cascade,
  foreign key (membership_id, community_id)
    references community_memberships (id, community_id) on delete cascade
);

-- Une reponse par membre et par occurrence. L'absence de ligne signifie
-- « a renseigner » : elle n'est jamais convertie.
create unique index availabilities_one_per_session
  on availabilities (session_id, membership_id)
  where session_id is not null;

create unique index availabilities_one_per_event
  on availabilities (event_id, membership_id)
  where session_id is null;

create index availabilities_by_membership on availabilities (membership_id);

-- Ressource separee : la confidentialite du motif est imposee en base par sa
-- propre politique RLS, pas seulement par l'interface.
create table availability_reasons (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  availability_id uuid not null,
  author_user_id uuid not null references profiles (id) on delete cascade,
  text text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (availability_id),
  foreign key (availability_id, community_id)
    references availabilities (id, community_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Repetitions
-- ---------------------------------------------------------------------------

create table rehearsals (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  event_id uuid not null,
  label text not null default 'Repetition',
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  location_name text not null default '',
  location_address text not null default '',
  room text not null default '',
  attendance_expected boolean not null default true,
  constraint rehearsal_end_after_start check (ends_at > starts_at),
  unique (id, community_id),
  foreign key (event_id, community_id)
    references events (id, community_id) on delete cascade
);

create table rehearsal_teams (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  rehearsal_id uuid not null,
  team_id uuid not null,
  unique (rehearsal_id, team_id),
  foreign key (rehearsal_id, community_id)
    references rehearsals (id, community_id) on delete cascade,
  foreign key (team_id, community_id)
    references event_teams (id, community_id) on delete cascade
);

create table rehearsal_availabilities (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  rehearsal_id uuid not null,
  membership_id uuid not null,
  answer availability_answer not null,
  needs_reconfirmation boolean not null default false,
  answered_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (rehearsal_id, membership_id),
  unique (id, community_id),
  foreign key (rehearsal_id, community_id)
    references rehearsals (id, community_id) on delete cascade,
  foreign key (membership_id, community_id)
    references community_memberships (id, community_id) on delete cascade
);

create table rehearsal_availability_reasons (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  rehearsal_availability_id uuid not null,
  author_user_id uuid not null references profiles (id) on delete cascade,
  text text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (rehearsal_availability_id),
  foreign key (rehearsal_availability_id, community_id)
    references rehearsal_availabilities (id, community_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Chants
-- ---------------------------------------------------------------------------

create table songs (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  song_key text,
  tempo integer check (tempo is null or (tempo > 20 and tempo < 400)),
  default_lead text,
  -- Liens externes uniquement : aucune parole protegee n'est stockee.
  links text[] not null default '{}',
  notes text,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (id, community_id)
);

create table setlist_items (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  event_id uuid not null,
  -- null = liste commune a l'evenement, qui n'a pas de sous-evenement.
  session_id uuid,
  sequence text not null,
  "order" integer not null default 1,
  song_id uuid,
  free_title text,
  links text[] not null default '{}',
  notes text,
  constraint song_or_free_title check (
    song_id is not null or (free_title is not null and length(trim(free_title)) > 0)
  ),
  foreign key (event_id, community_id)
    references events (id, community_id) on delete cascade,
  foreign key (session_id, community_id)
    references event_sessions (id, community_id) on delete cascade,
  foreign key (song_id, community_id)
    references songs (id, community_id) on delete set null
);

create index setlist_items_by_event on setlist_items (event_id, session_id, "order");

-- ---------------------------------------------------------------------------
-- Dress-code et ressources
-- ---------------------------------------------------------------------------

create table dress_codes (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  event_id uuid not null,
  -- null = consigne commune a l'evenement.
  team_id uuid,
  theme text not null default '',
  mood text not null default '',
  colors text[] not null default '{}',
  materials text not null default '',
  instruction text not null default '',
  updated_at timestamptz not null default now(),
  unique (id, community_id),
  foreign key (event_id, community_id)
    references events (id, community_id) on delete cascade,
  foreign key (team_id, community_id)
    references event_teams (id, community_id) on delete cascade
);

-- Une consigne commune et au plus une variante par equipe.
create unique index dress_codes_one_common_per_event
  on dress_codes (event_id)
  where team_id is null;
create unique index dress_codes_one_per_team
  on dress_codes (event_id, team_id)
  where team_id is not null;

create table event_assets (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  event_id uuid not null,
  dress_code_id uuid,
  -- Chemin dans un bucket Storage prive.
  storage_path text not null,
  filename text not null,
  mime_type text not null,
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 5242880),
  -- Texte alternatif obligatoire.
  alt text not null check (length(trim(alt)) > 0),
  uploaded_by uuid not null references profiles (id),
  created_at timestamptz not null default now(),
  constraint mime_type_image check (
    mime_type in ('image/jpeg', 'image/png', 'image/webp', 'image/avif')
  ),
  foreign key (event_id, community_id)
    references events (id, community_id) on delete cascade,
  foreign key (dress_code_id, community_id)
    references dress_codes (id, community_id) on delete set null
);

-- ---------------------------------------------------------------------------
-- Messagerie
-- ---------------------------------------------------------------------------

create table event_messages (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  event_id uuid not null,
  author_user_id uuid not null references profiles (id),
  body text not null check (length(trim(body)) > 0 and length(body) <= 4000),
  mentions uuid[] not null default '{}',
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  edited_at timestamptz,
  moderated_by uuid references profiles (id),
  moderation_note text,
  deleted_at timestamptz,
  foreign key (event_id, community_id)
    references events (id, community_id) on delete cascade
);

create index event_messages_recent on event_messages (event_id, created_at desc);

-- Une seule annonce epinglee par evenement.
create unique index event_messages_single_pinned
  on event_messages (event_id)
  where pinned;

create table message_read_cursors (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  event_id uuid not null,
  user_id uuid not null references profiles (id) on delete cascade,
  last_read_at timestamptz not null default now(),
  unique (event_id, user_id),
  foreign key (event_id, community_id)
    references events (id, community_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------

create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles (id) on delete cascade,
  community_id uuid references communities (id) on delete cascade,
  event_id uuid references events (id) on delete cascade,
  kind text not null,
  title text not null,
  body text not null,
  href text,
  created_at timestamptz not null default now(),
  read_at timestamptz
);

create index notifications_by_recipient
  on notifications (user_id, created_at desc);
create index notifications_unread on notifications (user_id) where read_at is null;

create table notification_preferences (
  user_id uuid primary key references profiles (id) on delete cascade,
  email_immediate boolean not null default true,
  digest_discussion boolean not null default false,
  subscription_scope subscription_scope not null default 'toute_la_communaute',
  muted_event_ids uuid[] not null default '{}',
  -- Rappels en heures avant le debut. Par defaut 48 et 24.
  reminder_offsets_hours integer[] not null default '{48,24}'
);

-- Outbox transactionnelle : ecrite dans la meme transaction que la
-- modification metier, puis consommee par un worker.
create table notification_outbox (
  id uuid primary key default gen_random_uuid(),
  -- Deux reprises de la meme notification logique partagent cette cle.
  idempotency_key text not null unique,
  kind text not null,
  recipient_user_id uuid not null references profiles (id) on delete cascade,
  community_id uuid references communities (id) on delete cascade,
  event_id uuid references events (id) on delete cascade,
  subject text not null,
  body text not null,
  state outbox_state not null default 'enregistre',
  attempts integer not null default 0 check (attempts >= 0),
  scheduled_for timestamptz not null default now(),
  last_error text,
  provider_message_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index notification_outbox_due
  on notification_outbox (state, scheduled_for);

create table audit_logs (
  id uuid primary key default gen_random_uuid(),
  community_id uuid references communities (id) on delete cascade,
  actor_user_id uuid not null references profiles (id),
  action text not null,
  target_type text not null,
  target_id uuid,
  metadata jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);

create index audit_logs_by_community on audit_logs (community_id, at desc);

-- ---------------------------------------------------------------------------
-- Import
-- ---------------------------------------------------------------------------

create table import_jobs (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references communities (id) on delete cascade,
  created_by uuid not null references profiles (id),
  filename text not null,
  state import_job_state not null default 'charge',
  -- Annee proposee pour les feuilles sans annee : a valider par l'admin.
  assumed_year integer,
  year_evidence text,
  -- Deduire « indisponible » hors creneaux cites : choix explicite.
  infer_missing_as_unavailable boolean not null default false,
  summary jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (id, community_id)
);

create table import_rows (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null,
  community_id uuid not null references communities (id) on delete cascade,
  kind import_row_kind not null,
  -- Provenance exacte conservee pour controler les anomalies.
  sheet text not null,
  cell text not null,
  raw_value text not null default '',
  parsed jsonb not null default '{}'::jsonb,
  issues text[] not null default '{}',
  skipped boolean not null default false,
  foreign key (job_id, community_id)
    references import_jobs (id, community_id) on delete cascade
);

create index import_rows_by_job on import_rows (job_id, kind);

create table imported_people (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null,
  community_id uuid not null references communities (id) on delete cascade,
  last_name text not null default '',
  first_name text not null default '',
  raw_skills text not null default '',
  source_cells text[] not null default '{}',
  suggested_membership_id uuid,
  suggestion_score numeric(4, 3),
  linked_membership_id uuid,
  status imported_person_status not null default 'a_rapprocher',
  foreign key (job_id, community_id)
    references import_jobs (id, community_id) on delete cascade,
  foreign key (suggested_membership_id, community_id)
    references community_memberships (id, community_id) on delete set null,
  foreign key (linked_membership_id, community_id)
    references community_memberships (id, community_id) on delete set null
);

create index imported_people_by_job on imported_people (job_id, status);

-- ###########################################################################
-- Securite au niveau des lignes et privileges
-- source : supabase/migrations/0002_rls.sql
-- ###########################################################################

-- ---------------------------------------------------------------------------
-- Diapason - securite au niveau des lignes
--
-- Principe : les permissions viennent des adhesions autoritaires en base.
-- Jamais d'un role envoye par le navigateur, jamais d'une metadonnee de
-- profil modifiable par son proprietaire.
-- ---------------------------------------------------------------------------

-- Fonctions d'aide. `security definer` avec un `search_path` fige, et
-- `stable` pour etre evaluees une fois par requete.

create or replace function diapason_is_active_member(target_community uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from community_memberships m
    where m.community_id = target_community
      and m.user_id = auth.uid()
      and m.status = 'active'
  );
$$;

create or replace function diapason_is_active_admin(target_community uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from community_memberships m
    where m.community_id = target_community
      and m.user_id = auth.uid()
      and m.status = 'active'
      and m.role = 'admin'
  );
$$;

-- Mon adhesion dans cette communaute, utilisee pour les ecritures « pour soi ».
create or replace function diapason_my_membership(target_community uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select m.id
  from community_memberships m
  where m.community_id = target_community
    and m.user_id = auth.uid()
    and m.status = 'active'
  limit 1;
$$;

-- Un evenement est-il visible pour moi, compte tenu de son etat ?
create or replace function diapason_can_see_event(target_event uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from events e
    where e.id = target_event
      and diapason_is_active_member(e.community_id)
      and (e.state <> 'brouillon' or diapason_is_active_admin(e.community_id))
  );
$$;

-- Le plan d'un evenement est-il visible ? Pendant la collecte, les
-- affectations en preparation restent reservees aux admins.
create or replace function diapason_can_see_plan(target_event uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from events e
    where e.id = target_event
      and diapason_is_active_member(e.community_id)
      and (
        diapason_is_active_admin(e.community_id)
        or e.state in ('publie', 'annule', 'archive')
      )
  );
$$;

create or replace function diapason_event_of_plan(target_plan uuid)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select p.event_id from event_plans p where p.id = target_plan;
$$;

-- ---------------------------------------------------------------------------
-- Activation de RLS sur toutes les tables exposees
-- ---------------------------------------------------------------------------

alter table profiles enable row level security;
alter table communities enable row level security;
alter table community_memberships enable row level security;
alter table join_requests enable row level security;
alter table skills enable row level security;
alter table membership_skills enable row level security;
alter table planning_templates enable row level security;
alter table template_fields enable row level security;
alter table events enable row level security;
alter table event_sessions enable row level security;
alter table event_teams enable row level security;
alter table event_team_members enable row level security;
alter table event_plans enable row level security;
alter table event_role_slots enable row level security;
alter table assignments enable row level security;
alter table availabilities enable row level security;
alter table availability_reasons enable row level security;
alter table rehearsals enable row level security;
alter table rehearsal_teams enable row level security;
alter table rehearsal_availabilities enable row level security;
alter table rehearsal_availability_reasons enable row level security;
alter table songs enable row level security;
alter table setlist_items enable row level security;
alter table dress_codes enable row level security;
alter table event_assets enable row level security;
alter table event_messages enable row level security;
alter table message_read_cursors enable row level security;
alter table notifications enable row level security;
alter table notification_preferences enable row level security;
alter table notification_outbox enable row level security;
alter table audit_logs enable row level security;
alter table import_jobs enable row level security;
alter table import_rows enable row level security;
alter table imported_people enable row level security;

-- ---------------------------------------------------------------------------
-- Profils
-- ---------------------------------------------------------------------------

-- Je lis mon profil, et les profils des personnes avec qui je partage une
-- communaute. Rien de plus : on ne decouvre pas les autres ministeres d'un
-- utilisateur.
create policy profiles_select on profiles for select
using (
  id = auth.uid()
  or exists (
    select 1
    from community_memberships mine
    join community_memberships theirs
      on theirs.community_id = mine.community_id
    where mine.user_id = auth.uid()
      and mine.status = 'active'
      and theirs.user_id = profiles.id
      and theirs.status = 'active'
  )
);

create policy profiles_update_self on profiles for update
using (id = auth.uid())
with check (id = auth.uid());

-- ---------------------------------------------------------------------------
-- Communautes
-- ---------------------------------------------------------------------------

-- Le catalogue est public pour un compte connecte : il ne contient que nom,
-- type, description et responsable affiche.
create policy communities_select on communities for select
using (auth.uid() is not null);

create policy communities_update_admin on communities for update
using (diapason_is_active_admin(id))
with check (diapason_is_active_admin(id));

-- La creation passe par la fonction `create_community_with_admin` : aucune
-- insertion directe n'est autorisee, pour garantir l'atomicite.

-- ---------------------------------------------------------------------------
-- Adhesions et demandes
-- ---------------------------------------------------------------------------

create policy memberships_select on community_memberships for select
using (user_id = auth.uid() or diapason_is_active_member(community_id));

-- Les changements de role et les revocations passent par des fonctions
-- dediees : pas de mise a jour libre de colonnes.

create policy join_requests_select on join_requests for select
using (user_id = auth.uid() or diapason_is_active_admin(community_id));

create policy join_requests_insert_self on join_requests for insert
with check (
  user_id = auth.uid()
  and status = 'en_attente'
  and not diapason_is_active_member(community_id)
);

-- Le demandeur peut seulement annuler sa propre demande en attente.
create policy join_requests_cancel_self on join_requests for update
using (user_id = auth.uid() and status = 'en_attente')
with check (user_id = auth.uid() and status = 'annulee');

create policy join_requests_decide_admin on join_requests for update
using (diapason_is_active_admin(community_id) and status = 'en_attente')
with check (diapason_is_active_admin(community_id));

-- ---------------------------------------------------------------------------
-- Competences et modeles
-- ---------------------------------------------------------------------------

create policy skills_select on skills for select
using (diapason_is_active_member(community_id));
create policy skills_write on skills for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

create policy membership_skills_select on membership_skills for select
using (diapason_is_active_member(community_id));
create policy membership_skills_write on membership_skills for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

create policy templates_select on planning_templates for select
using (diapason_is_active_member(community_id));
create policy templates_write on planning_templates for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

create policy template_fields_select on template_fields for select
using (diapason_is_active_member(community_id));
create policy template_fields_write on template_fields for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

-- ---------------------------------------------------------------------------
-- Evenements
-- ---------------------------------------------------------------------------

create policy events_select on events for select
using (
  diapason_is_active_member(community_id)
  and (state <> 'brouillon' or diapason_is_active_admin(community_id))
);

create policy events_insert_admin on events for insert
with check (diapason_is_active_admin(community_id));

-- Un evenement archive n'est plus modifiable par les voies ordinaires.
create policy events_update_admin on events for update
using (diapason_is_active_admin(community_id) and state <> 'archive')
with check (diapason_is_active_admin(community_id));

create policy sessions_select on event_sessions for select
using (diapason_can_see_event(event_id));
create policy sessions_write on event_sessions for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

-- Les equipes appartiennent a l'evenement : elles se voient quand il se voit.
create policy event_teams_select on event_teams for select
using (diapason_can_see_event(event_id));
create policy event_teams_write on event_teams for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

create policy event_team_members_select on event_team_members for select
using (diapason_is_active_member(community_id));
create policy event_team_members_write on event_team_members for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

create policy plans_select on event_plans for select
using (diapason_can_see_plan(event_id));
create policy plans_write on event_plans for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

create policy slots_select on event_role_slots for select
using (diapason_can_see_plan(diapason_event_of_plan(plan_id)));
create policy slots_write on event_role_slots for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

-- Les affectations se voient quand le plan est visible.
create policy assignments_select on assignments for select
using (diapason_can_see_plan(diapason_event_of_plan(plan_id)));

create policy assignments_insert_admin on assignments for insert
with check (
  diapason_is_active_admin(community_id)
  and exists (
    select 1 from community_memberships m
    where m.id = membership_id and m.status = 'active'
  )
);

create policy assignments_update_admin on assignments for update
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

-- Le destinataire peut confirmer ou signaler un empechement, et rien d'autre :
-- ni le poste, ni la personne, ni le plan.
create policy assignments_respond_self on assignments for update
using (membership_id = diapason_my_membership(community_id))
with check (
  membership_id = diapason_my_membership(community_id)
  and state in ('confirmee', 'a_remplacer')
);

-- ---------------------------------------------------------------------------
-- Disponibilites et motifs
-- ---------------------------------------------------------------------------

-- Les reponses des autres membres sont visibles : elles servent a composer
-- les equipes. Le motif, lui, ne l'est pas.
create policy availabilities_select on availabilities for select
using (diapason_is_active_member(community_id));

create policy availabilities_insert_self on availabilities for insert
with check (membership_id = diapason_my_membership(community_id));

create policy availabilities_update_self on availabilities for update
using (membership_id = diapason_my_membership(community_id))
with check (membership_id = diapason_my_membership(community_id));

-- Un admin peut marquer une reconfirmation apres un changement d'horaire,
-- mais il ne reecrit pas la reponse elle-meme en silence : l'application ne
-- modifie que `needs_reconfirmation`, et la trace est conservee.
create policy availabilities_reconfirm_admin on availabilities for update
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

-- Motif prive : auteur et admins de cette communaute uniquement.
create policy reasons_select on availability_reasons for select
using (
  author_user_id = auth.uid() or diapason_is_active_admin(community_id)
);

create policy reasons_write_self on availability_reasons for all
using (author_user_id = auth.uid())
with check (author_user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Repetitions
-- ---------------------------------------------------------------------------

create policy rehearsals_select on rehearsals for select
using (diapason_can_see_event(event_id));
create policy rehearsals_write on rehearsals for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

create policy rehearsal_teams_select on rehearsal_teams for select
using (diapason_is_active_member(community_id));
create policy rehearsal_teams_write on rehearsal_teams for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

create policy rehearsal_availabilities_select on rehearsal_availabilities
for select using (diapason_is_active_member(community_id));
create policy rehearsal_availabilities_self on rehearsal_availabilities
for all
using (membership_id = diapason_my_membership(community_id))
with check (membership_id = diapason_my_membership(community_id));

create policy rehearsal_reasons_select on rehearsal_availability_reasons
for select using (
  author_user_id = auth.uid() or diapason_is_active_admin(community_id)
);
create policy rehearsal_reasons_self on rehearsal_availability_reasons
for all
using (author_user_id = auth.uid())
with check (author_user_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Chants, dress-code, ressources
-- ---------------------------------------------------------------------------

create policy songs_select on songs for select
using (diapason_is_active_member(community_id));
create policy songs_write on songs for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

create policy setlist_select on setlist_items for select
using (diapason_can_see_event(event_id));
create policy setlist_write on setlist_items for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

create policy dress_codes_select on dress_codes for select
using (diapason_can_see_event(event_id));
create policy dress_codes_write on dress_codes for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

create policy assets_select on event_assets for select
using (diapason_can_see_event(event_id));
create policy assets_write on event_assets for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

-- ---------------------------------------------------------------------------
-- Messagerie
-- ---------------------------------------------------------------------------

-- Les abonnements Realtime passent par ces memes politiques : une adhesion
-- revoquee cesse de recevoir, meme sur une connexion deja ouverte.
create policy messages_select on event_messages for select
using (diapason_can_see_event(event_id) and deleted_at is null);

create policy messages_insert_member on event_messages for insert
with check (
  author_user_id = auth.uid()
  and diapason_is_active_member(community_id)
  and exists (
    select 1 from events e
    where e.id = event_id and e.state in ('collecte', 'publie')
  )
);

-- L'edition est limitee a son auteur.
create policy messages_update_author on event_messages for update
using (author_user_id = auth.uid())
with check (author_user_id = auth.uid());

-- La moderation est reservee aux admins et laisse une trace.
create policy messages_moderate_admin on event_messages for update
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

create policy cursors_self on message_read_cursors for all
using (user_id = auth.uid())
with check (user_id = auth.uid() and diapason_is_active_member(community_id));

-- ---------------------------------------------------------------------------
-- Notifications
-- ---------------------------------------------------------------------------

create policy notifications_select_self on notifications for select
using (user_id = auth.uid());

create policy notifications_update_self on notifications for update
using (user_id = auth.uid())
with check (user_id = auth.uid());

create policy preferences_self on notification_preferences for all
using (user_id = auth.uid())
with check (user_id = auth.uid());

-- L'outbox et le journal administratif ne sont jamais lisibles par le
-- navigateur : seul le worker, avec la cle secrete cote serveur, y accede.
create policy outbox_no_client_access on notification_outbox for select
using (false);

create policy audit_logs_select_admin on audit_logs for select
using (community_id is not null and diapason_is_active_admin(community_id));

-- ---------------------------------------------------------------------------
-- Import
-- ---------------------------------------------------------------------------

create policy import_jobs_admin on import_jobs for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

create policy import_rows_admin on import_rows for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

create policy imported_people_admin on imported_people for all
using (diapason_is_active_admin(community_id))
with check (diapason_is_active_admin(community_id));

-- ---------------------------------------------------------------------------
-- Privileges SQL : le role du navigateur ne peut pas tout faire
-- ---------------------------------------------------------------------------

revoke all on all tables in schema public from anon, authenticated;

grant select on
  profiles, communities, community_memberships, join_requests, skills,
  membership_skills, planning_templates,
  template_fields, events, event_sessions, event_teams, event_team_members,
  event_plans, event_role_slots,
  assignments, availabilities, availability_reasons, rehearsals,
  rehearsal_teams, rehearsal_availabilities, rehearsal_availability_reasons,
  songs, setlist_items, dress_codes, event_assets, event_messages,
  message_read_cursors, notifications, notification_preferences, audit_logs,
  import_jobs, import_rows, imported_people
to authenticated;

grant insert, update, delete on
  join_requests, skills, membership_skills,
  planning_templates, template_fields, events, event_sessions, event_teams,
  event_team_members, event_plans,
  event_role_slots, assignments, availabilities, availability_reasons,
  rehearsals, rehearsal_teams, rehearsal_availabilities,
  rehearsal_availability_reasons, songs, setlist_items, dress_codes,
  event_assets, event_messages, message_read_cursors, import_jobs,
  import_rows, imported_people
to authenticated;

grant update (read_at) on notifications to authenticated;
grant update on notification_preferences to authenticated;
grant insert on notification_preferences to authenticated;
grant update (first_name, last_name, declared_ministry, description,
  onboarding_choice) on profiles to authenticated;

-- Aucun acces client a l'outbox.
revoke all on notification_outbox from anon, authenticated;

-- Un membre ne peut pas s'attribuer un role ni changer de communaute : ces
-- colonnes ne sont jamais accessibles en ecriture directe.
revoke insert, update, delete on community_memberships from anon, authenticated;
revoke insert, update, delete on communities from anon, authenticated;
grant update (name, description, displayed_leader_name, other_label, timezone)
  on communities to authenticated;

-- ---------------------------------------------------------------------------
-- Le role de service
--
-- `service_role` contourne RLS par conception : c'est le role du worker
-- d'emails, qui tourne hors requete et n'a aucune session dont se reclamer.
-- Un projet Supabase neuf lui donne ces privileges par ses `default
-- privileges`. Mais `drop schema public cascade` les efface, et les tables
-- creees ensuite n'en heritent plus : le worker se heurte alors a un 42501
-- sur chaque lecture, sans que rien d'autre ne le signale.
--
-- On les redonne donc explicitement, ici et non dans le script de remise a
-- zero, pour que l'installation soit complete quelle que soit la facon dont
-- elle a commence.
-- ---------------------------------------------------------------------------
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant all on all routines in schema public to service_role;

-- ###########################################################################
-- Operations atomiques et declencheurs d'authentification
-- source : supabase/migrations/0003_operations.sql
-- ###########################################################################

-- ---------------------------------------------------------------------------
-- Diapason - operations atomiques
--
-- Ces fonctions ne sont pas des mises a jour libres de colonnes : elles
-- portent les invariants qui doivent tenir meme en cas de requetes
-- concurrentes. L'adaptateur de demonstration implemente les memes regles en
-- TypeScript, sous verrou.
-- ---------------------------------------------------------------------------

-- Postes installes a la creation d'une communaute. Les libelles sont
-- renommables ensuite sans changer leur type de donnee.
create or replace function diapason_seed_template(
  target_community uuid,
  community_kind community_type
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  new_template uuid;
  position integer := 0;
  seed record;
begin
  insert into planning_templates (community_id, name, version)
  values (
    target_community,
    case when community_kind = 'MLA' then 'Modele MLA'
         else 'Modele ' || community_kind::text end,
    1
  )
  returning id into new_template;

  for seed in
    select *
    from (
      values
        ('texte'::template_field_kind, 'Nom de l''evenement', 0, true),
        ('creneau_horaire', 'Heure de l''evenement', 0, true),
        ('lieu', 'Lieu de l''evenement', 0, false),
        ('texte_long', 'Description', 0, false)
    ) as general(kind, label, min_required, required)
  loop
    position := position + 1;
    insert into template_fields (
      community_id, template_id, kind, label, "order", assignable,
      min_required, multiple, allows_detail, required
    )
    values (
      target_community, new_template, seed.kind, seed.label, position, false,
      0, false, false, seed.required
    );
  end loop;

  if community_kind = 'MLA' then
    for seed in
      select *
      from (
        values
          ('LEAD', 1, false),
          ('Tenor', 1, false),
          ('Alto', 1, false),
          ('Soprano', 1, false),
          ('Pupitre double', 0, true),
          ('Piano', 1, false),
          ('Batterie', 1, false),
          ('Basse', 0, false),
          ('Guitare', 0, false)
      -- `poste` ne nomme que les colonnes de cette sous-requete : dans le
      -- corps de la boucle, seul `seed` existe. Ecrire `poste.label` plus bas
      -- donne « missing FROM-clause entry for table poste », a l'execution
      -- seulement. Constate le 3 decembre 2026 : aucune communaute ne
      -- pouvait etre creee.
      ) as poste(label, min_required, allows_detail)
    loop
      position := position + 1;
      insert into template_fields (
        community_id, template_id, kind, label, "order", assignable,
        min_required, multiple, allows_detail, required
      )
      values (
        target_community, new_template, 'poste', seed.label, position, true,
        seed.min_required, true, seed.allows_detail, false
      );
    end loop;

    position := position + 1;
    insert into template_fields (
      community_id, template_id, kind, label, "order", assignable,
      min_required, multiple, allows_detail, required
    )
    -- Dix colonnes, donc dix valeurs : `required` manquait, et PostgreSQL
    -- repondait « INSERT has more target columns than expressions ». Comme
    -- les autres fautes de ce fichier, a l'execution seulement -- et celle-ci
    -- se cachait derriere la precedente, puisque plpgsql s'arrete a la
    -- premiere instruction fautive. Constate le 3 decembre 2026, apres
    -- correction de la boucle des postes.
    values (
      target_community, new_template, 'dress_code', 'Dress-code', position,
      false, 0, false, false, false
    );

    for seed in
      select *
      from (
        values
          ('Charge des paroles', false),
          ('Mass Choir', false),
          ('Danse / bannieres', false),
          ('Referent Planning', false),
          ('Referent dress-code', true)
      ) as poste(label, allows_detail)
    loop
      position := position + 1;
      insert into template_fields (
        community_id, template_id, kind, label, "order", assignable,
        min_required, multiple, allows_detail, required
      )
      values (
        target_community, new_template, 'poste', seed.label, position, true,
        0, true, seed.allows_detail, false
      );
    end loop;
  else
    -- Accueil, Sonorisation, Integration, Autre : Star 1 a Star 4, avec la
    -- possibilite d'ajouter Star 5 et suivants.
    for seed in
      select *
      from (
        values ('Star 1', 1), ('Star 2', 0), ('Star 3', 0), ('Star 4', 0),
               ('Referent Planning', 0)
      ) as poste(label, min_required)
    loop
      position := position + 1;
      insert into template_fields (
        community_id, template_id, kind, label, "order", assignable,
        min_required, multiple, allows_detail, required
      )
      values (
        target_community, new_template, 'poste', seed.label, position, true,
        seed.min_required, true, false, false
      );
    end loop;
  end if;

  -- Lieu et heure de repetition, pour tous les types.
  position := position + 1;
  insert into template_fields (
    community_id, template_id, kind, label, "order", assignable,
    min_required, multiple, allows_detail, required
  )
  values (
    target_community, new_template, 'repetition_lieu',
    'Lieu de la repetition', position, false, 0, false, false, false
  );

  position := position + 1;
  insert into template_fields (
    community_id, template_id, kind, label, "order", assignable,
    min_required, multiple, allows_detail, required
  )
  values (
    target_community, new_template, 'repetition_horaire',
    'Heure de la repetition', position, false, 0, false, false, false
  );

  return new_template;
end;
$$;

-- ---------------------------------------------------------------------------
-- Creation d'une communaute
-- ---------------------------------------------------------------------------

create or replace function create_community_with_admin(
  user_id uuid,
  name text,
  type text,
  other_label text,
  description text,
  displayed_leader_name text,
  timezone text
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  new_community uuid;
  new_membership uuid;
  new_template uuid;
  base_slug text;
  candidate text;
  suffix integer := 1;
  kind community_type := type::community_type;
begin
  -- L'appelant ne peut creer une communaute que pour lui-meme.
  if user_id is null or user_id <> auth.uid() then
    raise exception 'not_authorized: creation reservee a la session courante';
  end if;

  if not exists (
    select 1 from profiles p
    where p.id = user_id and p.email_verified_at is not null
  ) then
    raise exception 'email_not_verified: verifiez votre email avant de creer une communaute';
  end if;

  base_slug := regexp_replace(lower(unaccent_safe(name)), '[^a-z0-9]+', '-', 'g');
  base_slug := trim(both '-' from left(base_slug, 60));
  if base_slug = '' then base_slug := 'communaute'; end if;
  candidate := base_slug;
  while exists (select 1 from communities c where c.slug = candidate) loop
    suffix := suffix + 1;
    candidate := base_slug || '-' || suffix;
  end loop;

  insert into communities (
    slug, name, type, other_label, description, displayed_leader_name,
    created_by, timezone
  )
  values (
    candidate, name, kind,
    case when kind = 'AUTRE' then other_label else null end,
    coalesce(description, ''), coalesce(displayed_leader_name, ''),
    user_id, coalesce(timezone, 'Europe/Paris')
  )
  returning id into new_community;

  -- Le createur devient admin de cette communaute, et d'aucune autre.
  insert into community_memberships (community_id, user_id, role, status)
  values (new_community, user_id, 'admin', 'active')
  returning id into new_membership;

  new_template := diapason_seed_template(new_community, kind);

  -- Competences de depart. Les equipes, elles, se creent dans chaque
  -- evenement : une communaute n'en a pas d'avance.
  if kind = 'MLA' then
    insert into skills (community_id, label)
    select new_community, label
    from unnest(array[
      'LEAD', 'Tenor', 'Alto', 'Mezzo-soprano', 'Soprano',
      'Piano', 'Batterie', 'Basse', 'Guitare'
    ]) as label;
  else
    insert into skills (community_id, label)
    select new_community, label
    from unnest(array['Accueil', 'Orientation', 'Technique']) as label;
  end if;

  insert into notification_preferences (user_id)
  values (user_id)
  on conflict (user_id) do nothing;

  insert into audit_logs (community_id, actor_user_id, action, target_type, target_id, metadata)
  values (
    new_community, user_id, 'communaute.creee', 'community', new_community,
    json_build_object('type', kind, 'templateVersion', 1)::jsonb
  );

  return json_build_object(
    'community_id', new_community,
    'membership_id', new_membership,
    'template_id', new_template
  );
end;
$$;

-- Retire les accents sans dependre de l'extension unaccent.
create or replace function unaccent_safe(value text)
returns text
language sql
immutable
as $$
  select translate(
    value,
    'àâäáãåçéèêëíìîïñóòôöõúùûüýÿÀÂÄÁÃÅÇÉÈÊËÍÌÎÏÑÓÒÔÖÕÚÙÛÜÝ',
    'aaaaaaceeeeiiiinooooouuuuyyAAAAAACEEEEIIIINOOOOOUUUUY'
  );
$$;

-- ---------------------------------------------------------------------------
-- Acceptation d'une demande d'adhesion
-- ---------------------------------------------------------------------------

create or replace function accept_join_request(
  actor_user_id uuid,
  request_id uuid,
  note text
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  demande join_requests;
  existante community_memberships;
  new_membership uuid;
  nom_communaute text;
begin
  if actor_user_id is null or actor_user_id <> auth.uid() then
    raise exception 'not_authorized';
  end if;

  -- Verrouille la demande : deux admins ne la traitent pas deux fois.
  select * into demande from join_requests where id = request_id for update;
  if demande is null then
    raise exception 'join_request_missing: demande introuvable';
  end if;
  if demande.status <> 'en_attente' then
    raise exception 'join_request_not_pending: cette demande a deja ete traitee';
  end if;
  if not diapason_is_active_admin(demande.community_id) then
    raise exception 'not_community_admin: reserve aux admins de cette communaute';
  end if;

  select * into existante
  from community_memberships
  where community_id = demande.community_id and user_id = demande.user_id
  for update;

  if existante is null then
    insert into community_memberships (community_id, user_id, role, status)
    values (demande.community_id, demande.user_id, 'membre', 'active')
    returning id into new_membership;
  else
    update community_memberships
    set status = 'active',
        revoked_at = null,
        joined_at = now(),
        role = case when existante.role = 'admin' then 'admin' else 'membre' end
    where id = existante.id
    returning id into new_membership;
  end if;

  update join_requests
  set status = 'acceptee',
      decided_by = actor_user_id,
      decided_at = now(),
      decision_note = note
  where id = request_id;

  select c.name into nom_communaute from communities c where c.id = demande.community_id;

  insert into notifications (user_id, community_id, kind, title, body, href)
  values (
    demande.user_id, demande.community_id, 'adhesion_acceptee',
    'Demande d''adhesion acceptee',
    'Votre demande d''adhesion a « ' || coalesce(nom_communaute, 'la communaute') || ' » a ete acceptee.',
    '/c/' || demande.community_id || '/planning'
  );

  insert into notification_outbox (
    idempotency_key, kind, recipient_user_id, community_id, subject, body
  )
  values (
    encode(digest('adhesion_acceptee' || demande.user_id::text || request_id::text, 'sha256'), 'hex'),
    'adhesion_acceptee', demande.user_id, demande.community_id,
    'Demande d''adhesion acceptee',
    'Votre demande a ete acceptee.'
  )
  on conflict (idempotency_key) do nothing;

  insert into audit_logs (community_id, actor_user_id, action, target_type, target_id, metadata)
  values (
    demande.community_id, actor_user_id, 'adhesion.acceptee', 'join_request',
    request_id, json_build_object('userId', demande.user_id)::jsonb
  );

  return json_build_object('membership_id', new_membership);
end;
$$;

-- ---------------------------------------------------------------------------
-- Changement de role, avec protection du dernier admin
-- ---------------------------------------------------------------------------

create or replace function change_membership_role(
  actor_user_id uuid,
  membership_id uuid,
  role text
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  cible community_memberships;
  nouveau membership_role := role::membership_role;
  admins_restants integer;
begin
  if actor_user_id is null or actor_user_id <> auth.uid() then
    raise exception 'not_authorized';
  end if;

  select * into cible from community_memberships where id = membership_id for update;
  if cible is null then
    raise exception 'membership_missing: adhesion introuvable';
  end if;
  if not diapason_is_active_admin(cible.community_id) then
    raise exception 'not_community_admin: reserve aux admins de cette communaute';
  end if;

  if cible.role = 'admin' and nouveau = 'membre' then
    -- Le verrou pris sur la ligne cible serialise deux retrogradations
    -- simultanees : la seconde voit l'etat deja a jour.
    select count(*) into admins_restants
    from community_memberships m
    where m.community_id = cible.community_id
      and m.status = 'active'
      and m.role = 'admin'
      and m.id <> cible.id;
    if admins_restants = 0 then
      raise exception 'last_admin_protected: cette communaute doit conserver au moins un admin actif';
    end if;
  end if;

  update community_memberships set role = nouveau where id = membership_id;

  insert into audit_logs (community_id, actor_user_id, action, target_type, target_id, metadata)
  values (
    cible.community_id, actor_user_id,
    case when nouveau = 'admin' then 'role.promu' else 'role.retrograde' end,
    'community_membership', membership_id,
    json_build_object('userId', cible.user_id, 'role', nouveau)::jsonb
  );

  return json_build_object('membership_id', membership_id);
end;
$$;

-- ---------------------------------------------------------------------------
-- Revocation d'une adhesion
-- ---------------------------------------------------------------------------

create or replace function revoke_membership(
  actor_user_id uuid,
  membership_id uuid
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  cible community_memberships;
  est_soi boolean;
  admins_restants integer;
  a_remplacer integer := 0;
begin
  if actor_user_id is null or actor_user_id <> auth.uid() then
    raise exception 'not_authorized';
  end if;

  select * into cible from community_memberships where id = membership_id for update;
  if cible is null then
    raise exception 'membership_missing: adhesion introuvable';
  end if;

  est_soi := cible.user_id = actor_user_id;
  if not est_soi and not diapason_is_active_admin(cible.community_id) then
    raise exception 'not_community_admin: reserve aux admins de cette communaute';
  end if;

  if cible.role = 'admin' then
    select count(*) into admins_restants
    from community_memberships m
    where m.community_id = cible.community_id
      and m.status = 'active'
      and m.role = 'admin'
      and m.id <> cible.id;
    if admins_restants = 0 then
      raise exception 'last_admin_protected: le dernier admin actif ne peut pas quitter la communaute';
    end if;
  end if;

  update community_memberships
  set status = 'revoked', revoked_at = now()
  where id = membership_id;

  -- Les affectations futures sont signalees a remplacer, jamais effacees.
  with futures as (
    update assignments a
    set state = 'a_remplacer', updated_at = now()
    -- `cible.id` et non `membership_id` : `assignments` a elle aussi une
    -- colonne `membership_id`, et PostgreSQL refuse alors de choisir entre
    -- la colonne et le parametre (« column reference is ambiguous »).
    where a.membership_id = cible.id
      and a.state <> 'retiree'
      and exists (
        select 1
        from event_plans p
        join events e on e.id = p.event_id
        -- Un plan rattache a tout l'evenement n'a pas de sous-evenement :
        -- c'est alors l'horaire de l'evenement qui dit s'il est a venir.
        left join event_sessions s on s.id = p.session_id
        where p.id = a.plan_id
          and coalesce(s.starts_at, e.starts_at) > now()
      )
    returning 1
  )
  select count(*) into a_remplacer from futures;

  if a_remplacer > 0 then
    insert into notifications (user_id, community_id, kind, title, body, href)
    select m.user_id, cible.community_id, 'affectation_a_remplacer',
           'Remplacement necessaire',
           'Un membre a quitte la communaute : ' || a_remplacer ||
             ' affectation(s) future(s) a remplacer.',
           '/c/' || cible.community_id || '/planning'
    from community_memberships m
    where m.community_id = cible.community_id
      and m.status = 'active'
      and m.role = 'admin';
  end if;

  insert into audit_logs (community_id, actor_user_id, action, target_type, target_id, metadata)
  values (
    cible.community_id, actor_user_id,
    case when est_soi then 'adhesion.quittee' else 'adhesion.revoquee' end,
    'community_membership', membership_id,
    json_build_object('userId', cible.user_id, 'assignmentsToReplace', a_remplacer)::jsonb
  );

  return json_build_object(
    'membership_id', membership_id,
    'assignments_to_replace', a_remplacer
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Publication d'un evenement
-- ---------------------------------------------------------------------------

create or replace function publish_event(
  actor_user_id uuid,
  event_id uuid,
  expected_version integer,
  accept_exceptions boolean
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  cible events;
  creneaux integer;
  occurrences integer;
  provisoires integer;
  equipes integer;
  equipes_sans_plan integer;
  postes_incomplets integer;
  non_confirmees integer;
  a_remplacer integer;
  membres_actifs integer;
  reponses integer;
  reponses_manquantes integer;
  nouvelle_version integer;
  nouvelle_publication integer;
begin
  if actor_user_id is null or actor_user_id <> auth.uid() then
    raise exception 'not_authorized';
  end if;

  select * into cible from events where id = event_id for update;
  if cible is null then
    raise exception 'event_missing: evenement introuvable';
  end if;
  if not diapason_is_active_admin(cible.community_id) then
    raise exception 'not_community_admin: reserve aux admins de cette communaute';
  end if;

  -- Verrou optimiste : deux admins ne publient pas la meme version.
  if cible.version <> expected_version then
    raise exception 'version_conflict: cet evenement a ete modifie entre-temps (version %)', cible.version;
  end if;
  if cible.state in ('annule', 'archive') then
    raise exception 'event_not_publishable: un evenement annule ou archive ne peut pas etre publie';
  end if;

  -- Les sous-evenements sont facultatifs. Un evenement qui n'en a aucun
  -- compte pour une occurrence : la sienne.
  select count(*) into creneaux from event_sessions where event_sessions.event_id = cible.id;
  occurrences := greatest(1, creneaux);

  select count(*) into provisoires
  from event_sessions s
  where s.event_id = cible.id and s.schedule_provisional;
  if creneaux = 0 and cible.schedule_provisional then
    provisoires := 1;
  end if;
  if provisoires > 0 then
    raise exception 'publication_blocked: horaire a definir sur % occurrence(s)', provisoires;
  end if;

  select count(*) into equipes from event_teams where event_teams.event_id = cible.id;
  if equipes = 0 then
    raise exception 'publication_blocked: aucune equipe creee dans cet evenement';
  end if;

  -- Une equipe sans rattachement ne sait pas quand elle sert.
  select count(*) into equipes_sans_plan
  from event_teams t
  where t.event_id = cible.id
    and not exists (select 1 from event_plans p where p.team_id = t.id);
  if equipes_sans_plan > 0 then
    raise exception 'publication_blocked: % equipe(s) sans rattachement', equipes_sans_plan;
  end if;

  -- Un poste desactive ou a minimum zero n'est jamais « incomplet ».
  select count(*) into postes_incomplets
  from event_role_slots slot
  join event_plans p on p.id = slot.plan_id
  where p.event_id = cible.id
    and slot.enabled
    and slot.min_required > (
      select count(*)
      from assignments a
      where a.slot_id = slot.id and a.state not in ('retiree', 'a_remplacer')
    );

  select count(*) into non_confirmees
  from assignments a
  join event_plans p on p.id = a.plan_id
  where p.event_id = cible.id and a.state = 'a_confirmer';

  select count(*) into a_remplacer
  from assignments a
  join event_plans p on p.id = a.plan_id
  where p.event_id = cible.id and a.state = 'a_remplacer';

  select count(*) into membres_actifs
  from community_memberships m
  where m.community_id = cible.community_id and m.status = 'active';

  select count(*) into reponses
  from availabilities av
  where av.event_id = cible.id
    and (av.session_id is null) = (creneaux = 0);

  reponses_manquantes := greatest(0, occurrences * membres_actifs - reponses);

  if not accept_exceptions and (
    postes_incomplets > 0 or non_confirmees > 0 or a_remplacer > 0
    or reponses_manquantes > 0
  ) then
    raise exception 'publication_needs_confirmation: la publication comporte des alertes, une confirmation explicite est requise';
  end if;

  nouvelle_version := cible.version + 1;
  nouvelle_publication := cible.published_version + 1;

  update events
  set state = 'publie',
      version = nouvelle_version,
      published_version = nouvelle_publication,
      published_at = coalesce(cible.published_at, now()),
      updated_at = now()
  where id = cible.id;

  -- Notification et tache d'email dans la meme transaction que la
  -- modification metier. La cle d'idempotence inclut le numero de
  -- publication : une reprise n'envoie pas deux fois le meme message.
  insert into notifications (user_id, community_id, event_id, kind, title, body, href)
  select m.user_id, cible.community_id, cible.id, 'planning_publie',
         'Planning publie',
         'Le planning de « ' || cible.title || ' » est publie.',
         '/c/' || cible.community_id || '/evenements/' || cible.id
  from community_memberships m
  where m.community_id = cible.community_id and m.status = 'active';

  insert into notification_outbox (
    idempotency_key, kind, recipient_user_id, community_id, event_id,
    subject, body
  )
  select
    encode(digest(
      'planning_publie' || m.user_id::text || cible.id::text ||
      nouvelle_publication::text, 'sha256'
    ), 'hex'),
    'planning_publie', m.user_id, cible.community_id, cible.id,
    'Planning publie',
    'Le planning de « ' || cible.title || ' » est publie.'
  from community_memberships m
  where m.community_id = cible.community_id and m.status = 'active'
  on conflict (idempotency_key) do nothing;

  insert into audit_logs (community_id, actor_user_id, action, target_type, target_id, metadata)
  values (
    cible.community_id, actor_user_id, 'evenement.publie', 'event', cible.id,
    json_build_object(
      'publishedVersion', nouvelle_publication,
      'postesIncomplets', postes_incomplets,
      'nonConfirmees', non_confirmees,
      'aRemplacer', a_remplacer,
      'reponsesManquantes', reponses_manquantes
    )::jsonb
  );

  return json_build_object(
    'event_id', cible.id,
    'version', nouvelle_version,
    'published_version', nouvelle_publication
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Privileges d'execution
-- ---------------------------------------------------------------------------

revoke all on function create_community_with_admin from public, anon;
revoke all on function accept_join_request from public, anon;
revoke all on function change_membership_role from public, anon;
revoke all on function revoke_membership from public, anon;
revoke all on function publish_event from public, anon;

grant execute on function create_community_with_admin to authenticated;
grant execute on function accept_join_request to authenticated;
grant execute on function change_membership_role to authenticated;
grant execute on function revoke_membership to authenticated;
grant execute on function publish_event to authenticated;

-- ---------------------------------------------------------------------------
-- Supabase Auth : creation du profil, et suivi de la confirmation d'email
--
-- Le profil ne peut pas etre ecrit par l'application au moment de
-- l'inscription : aucune session n'existe encore, et RLS refuserait. Il est
-- donc cree en base, par un declencheur, a partir des metadonnees passees a
-- `signUp`. `security definer` est necessaire pour ecrire malgre RLS ; le
-- `search_path` est fige pour qu'aucun objet homonyme ne puisse s'y glisser.
-- ---------------------------------------------------------------------------

create or replace function diapason_handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  donnees jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
  prenom text := nullif(trim(donnees ->> 'first_name'), '');
  nom text := nullif(trim(donnees ->> 'last_name'), '');
  choix text := coalesce(donnees ->> 'onboarding_choice', 'membre');
begin
  -- Un compte cree hors du formulaire (invitation, console) n'a pas de
  -- metadonnees : on retombe sur l'email plutot que d'echouer et de bloquer
  -- la creation du compte.
  insert into profiles (
    id, email, first_name, last_name,
    declared_ministry, description, onboarding_choice, email_verified_at
  )
  values (
    new.id,
    new.email,
    coalesce(prenom, split_part(new.email, '@', 1)),
    coalesce(nom, '-'),
    coalesce(donnees ->> 'declared_ministry', ''),
    nullif(trim(donnees ->> 'description'), ''),
    case when choix = 'responsable' then 'responsable' else 'membre' end::onboarding_choice,
    new.email_confirmed_at
  )
  on conflict (id) do nothing;

  insert into notification_preferences (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

drop trigger if exists diapason_on_auth_user_created on auth.users;
create trigger diapason_on_auth_user_created
  after insert on auth.users
  for each row execute function diapason_handle_new_user();

-- La confirmation de l'email est detenue par Supabase Auth. Le profil la
-- recopie pour que l'application la lise sans interroger le schema `auth`.
create or replace function diapason_sync_email_confirmation()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.email_confirmed_at is distinct from old.email_confirmed_at
     or new.email is distinct from old.email then
    update profiles
    set email_verified_at = new.email_confirmed_at,
        email = new.email
    where id = new.id;
  end if;
  return new;
end;
$$;

drop trigger if exists diapason_on_auth_user_updated on auth.users;
create trigger diapason_on_auth_user_updated
  after update on auth.users
  for each row execute function diapason_sync_email_confirmation();

-- ###########################################################################
-- Bucket prive des visuels et ses politiques
-- source : supabase/migrations/0004_storage.sql
-- ###########################################################################

-- ---------------------------------------------------------------------------
-- Diapason - stockage prive des visuels de moodboard
--
-- Les visuels ne vivent pas sur le disque du serveur : un hebergement sans
-- disque persistant les perdrait a chaque deploiement. Ils vont dans un
-- bucket prive, avec ses propres politiques.
--
-- Pourquoi des politiques alors que l'application verifie deja l'adhesion :
-- parce qu'une erreur dans l'application ne doit pas suffire a ouvrir les
-- visuels de toutes les communautes. La base refuse d'elle-meme.
--
-- Convention de chemin, sur laquelle les politiques s'appuient :
--   <community_id>/<event_id>/<asset_id>.<extension>
-- Le premier segment est donc l'identifiant de communaute.
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'visuels',
  'visuels',
  false,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
)
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Identifiant de communaute porte par le chemin. `nullif` evite l'erreur de
-- conversion sur un chemin mal forme : la politique echoue alors proprement.
create or replace function diapason_community_of_object(object_name text)
returns uuid
language sql
stable
set search_path = public
as $$
  select nullif(split_part(object_name, '/', 1), '')::uuid;
$$;

-- ---------------------------------------------------------------------------
-- Politiques
-- ---------------------------------------------------------------------------

drop policy if exists "diapason_visuels_lecture" on storage.objects;
drop policy if exists "diapason_visuels_ecriture" on storage.objects;
drop policy if exists "diapason_visuels_suppression" on storage.objects;

-- Lecture : tout membre actif de la communaute du chemin. Le moodboard est
-- fait pour etre vu par l'equipe.
create policy "diapason_visuels_lecture"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'visuels'
    and diapason_is_active_member(diapason_community_of_object(name))
  );

-- Ecriture et suppression : les admins seuls. C'est la meme regle que
-- `evenement.modifier` cote service, redite ici.
create policy "diapason_visuels_ecriture"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'visuels'
    and diapason_is_active_admin(diapason_community_of_object(name))
  );

create policy "diapason_visuels_suppression"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'visuels'
    and diapason_is_active_admin(diapason_community_of_object(name))
  );

-- Pas de politique `update` : un visuel se remplace en supprimant puis en
-- reteleversant, ce que fait le service. Sans politique, `update` est refuse.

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
