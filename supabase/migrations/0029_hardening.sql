-- Triple R Rentals · build step 24 · hardening. SPEC §7: "Rate limits on
-- sign-in, inquiry, booking and proof upload". Inquiry (0011), booking (0017)
-- and proof upload (0015) have theirs; this adds the one for sign-in.
--
-- Supabase Auth has its own limits per address of the caller. This one is the
-- app's own, per account: after 10 wrong passwords for one email address in
-- 15 minutes, or 30 from one network address, the sign-in form stops asking
-- the provider and tells the person to wait.
--
-- What is kept is a SHA-256 hash, worked out by the server before it reaches
-- the database: never an email address, a password or a network address.
-- Rows older than a day are removed whenever a failure is recorded.
--
-- Only the server's privileged connection (role app_rentals) reads or writes
-- this. No signed-in person and no visitor has any grant on the table or the
-- functions, so nobody can read it, and nobody can lock another person out
-- by calling a function directly.

create table if not exists rentals.sign_in_attempts (
  id uuid primary key default gen_random_uuid(),
  kind text not null constraint sign_in_attempts_kind_check check (kind in ('email', 'address')),
  key_hash text not null constraint sign_in_attempts_hash_check check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()  -- by convention; never changes
);

create index if not exists sign_in_attempts_key_idx on rentals.sign_in_attempts (key_hash, created_at desc);

alter table rentals.sign_in_attempts enable row level security;
revoke all on rentals.sign_in_attempts from public, anon, authenticated;
grant select, insert, delete on rentals.sign_in_attempts to app_rentals;
-- No policy: with row level security on, nobody but the privileged connection reaches a row.

-- True when this email, or this network address, has used up its tries.
create or replace function rentals.sign_in_blocked(p_email_hash text, p_address_hash text)
returns boolean
language sql
stable
set search_path = ''
as $$
  select
    (select count(*) from rentals.sign_in_attempts a
      where a.kind = 'email' and a.key_hash = p_email_hash and a.created_at > now() - interval '15 minutes') >= 10
    or
    (p_address_hash is not null and
     (select count(*) from rentals.sign_in_attempts a
       where a.kind = 'address' and a.key_hash = p_address_hash and a.created_at > now() - interval '15 minutes') >= 30)
$$;

-- One wrong password. Also clears out what is older than a day.
create or replace function rentals.sign_in_failed(p_email_hash text, p_address_hash text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  delete from rentals.sign_in_attempts a where a.created_at < now() - interval '1 day';
  insert into rentals.sign_in_attempts (kind, key_hash) values ('email', p_email_hash);
  if p_address_hash is not null then
    insert into rentals.sign_in_attempts (kind, key_hash) values ('address', p_address_hash);
  end if;
end
$$;

-- A right password: that email starts again from zero.
create or replace function rentals.sign_in_succeeded(p_email_hash text)
returns void
language sql
set search_path = ''
as $$
  delete from rentals.sign_in_attempts a where a.kind = 'email' and a.key_hash = p_email_hash
$$;

revoke all on function rentals.sign_in_blocked(text, text) from public, anon, authenticated;
revoke all on function rentals.sign_in_failed(text, text) from public, anon, authenticated;
revoke all on function rentals.sign_in_succeeded(text) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- SPEC §7 and §11 item 14: the privacy notice. Its text is the owner's to
-- write, so it is a setting that starts empty; the admin enters it under
-- Settings → Business details and the /privacy page shows it. While it is
-- empty the page says so and describes what the system keeps.
-- ---------------------------------------------------------------------------

insert into rentals.settings (key, value, is_public) values
  ('business_privacy_notice', '""'::jsonb, true)
on conflict (key) do nothing;
