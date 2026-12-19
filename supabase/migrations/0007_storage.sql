-- Triple R Rentals · build step 3 · storage buckets and their policies.
--
--   rentals-public  : unit photos. Anyone can read. Office staff write.
--   rentals-private : IDs, proofs of payment, contracts, checklist and meter
--                     photos. Never public; shown through signed links that
--                     last 10 minutes (lib/storage).
--
-- Path convention in rentals-private: a person's own uploads live under
-- "<their user id>/…". Office files (contracts and so on) live anywhere else.
--
-- The storage schema's structure is not touched: only rows in storage.buckets
-- and policies on storage.objects, every one named rentals_* and limited to
-- the two rentals-* buckets, so nothing of another app's bucket is affected.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('rentals-public', 'rentals-public', true, 5242880,
    array['image/jpeg', 'image/png', 'image/webp']),
  ('rentals-private', 'rentals-private', false, 10485760,
    array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- Read
drop policy if exists rentals_public_read on storage.objects;
create policy rentals_public_read on storage.objects
  for select to anon, authenticated
  using (bucket_id = 'rentals-public');

drop policy if exists rentals_private_read_own on storage.objects;
create policy rentals_private_read_own on storage.objects
  for select to authenticated
  using (
    bucket_id = 'rentals-private'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists rentals_private_read_office on storage.objects;
create policy rentals_private_read_office on storage.objects
  for select to authenticated
  using (bucket_id = 'rentals-private' and (select rentals.is_staff()));

-- Add
drop policy if exists rentals_private_insert_own on storage.objects;
create policy rentals_private_insert_own on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'rentals-private'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists rentals_office_insert on storage.objects;
create policy rentals_office_insert on storage.objects
  for insert to authenticated
  with check (bucket_id in ('rentals-public', 'rentals-private') and (select rentals.is_staff()));

-- Replace and delete: office staff only. A person cannot swap or remove a
-- file they already handed in (an ID, a proof of payment).
drop policy if exists rentals_office_update on storage.objects;
create policy rentals_office_update on storage.objects
  for update to authenticated
  using (bucket_id in ('rentals-public', 'rentals-private') and (select rentals.is_staff()))
  with check (bucket_id in ('rentals-public', 'rentals-private') and (select rentals.is_staff()));

drop policy if exists rentals_office_delete on storage.objects;
create policy rentals_office_delete on storage.objects
  for delete to authenticated
  using (bucket_id in ('rentals-public', 'rentals-private') and (select rentals.is_staff()));
