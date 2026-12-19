-- Triple R Rentals · run once by the project owner (not a migration).
--
-- Why this is not in supabase/migrations: migrations from 0008 on run as the
-- app's own database role, which may not create policies on storage.objects.
--
-- What it does: one extra read policy on the private bucket. It lets a
-- signed-in person open a file that is linked from a record they are allowed
-- to see:
--   * a meter photo, for a caretaker of the same property (build step 14);
--   * a checklist photo, for a caretaker of the property, and for the tenant
--     of the lease once the checklist is completed (build step 15);
--   * a maintenance ticket photo, for a caretaker of the property (step 16).
-- The decision is made by rentals.private_file_readable(), which the
-- migrations create and keep up to date. It only ever widens reading; it
-- gives nobody a way to add, replace or delete a file.
--
-- Until it is run: a photo is opened only by the person who uploaded it and
-- by office staff (the policies of 0007_storage.sql). Screens then say
-- "the photo could not be opened" to anyone else. Nothing else depends on it.
--
-- Run after migration 0018 (the function must exist). Safe to run twice.

drop policy if exists rentals_private_read_linked on storage.objects;
create policy rentals_private_read_linked on storage.objects
  for select to authenticated
  using (bucket_id = 'rentals-private' and rentals.private_file_readable(name));
