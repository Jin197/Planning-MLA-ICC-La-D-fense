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
