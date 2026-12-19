-- Triple R Rentals · run once by the project owner (not a migration).
--
-- Why this is not in supabase/migrations: migrations from 0008 on run as the
-- app's own database role, which may not add a bucket or create policies on
-- storage.objects.
--
-- What it does: makes one more private bucket, `rentals-hr`, for employee
-- documents (build step 18), with three policies of its own.
--
-- Why HR documents are not in `rentals-private`: the policies of
-- 0007_storage.sql let office staff read, replace and delete every file in
-- that bucket. An employment contract or an employee's ID is not for office
-- staff (SPEC §4, §5.7). The policies of 0007 name only `rentals-public` and
-- `rentals-private`, so they give nobody anything in this bucket.
--
-- Who can do what in `rentals-hr`, decided by two functions the migrations
-- create and keep up to date (0023_hr_records.sql):
--   read    hr and the admin; an employee, for a document of their own that
--           HR marked as shared with them   (rentals.hr_file_readable)
--   add     hr and the admin, under "<employee id>/…"
--   delete  hr and the admin                (rentals.hr_file_writable)
--   replace nobody: a new version is a new file
-- Files are opened through signed links that last 10 minutes, like every
-- other private file.
--
-- Until it is run: the bucket does not exist, so an upload on the employee
-- screen fails and the screen says the document was not uploaded. Nothing
-- else depends on it.
--
-- Run after migration 0023 (the functions must exist). Safe to run twice.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  ('rentals-hr', 'rentals-hr', false, 10485760,
    array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists rentals_hr_read on storage.objects;
create policy rentals_hr_read on storage.objects
  for select to authenticated
  using (bucket_id = 'rentals-hr' and rentals.hr_file_readable(name));

drop policy if exists rentals_hr_insert on storage.objects;
create policy rentals_hr_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'rentals-hr' and rentals.hr_file_writable(name));

drop policy if exists rentals_hr_delete on storage.objects;
create policy rentals_hr_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'rentals-hr' and rentals.hr_file_writable(name));
