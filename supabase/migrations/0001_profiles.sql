-- Triple R Rentals · build step 2 · profiles, the five roles, hr_role, role helpers.
--
-- Schema `rentals` already exists and anon, authenticated and app_rentals have
-- USAGE on it. Every object here is schema-qualified. Safe to apply twice.

-- ---------------------------------------------------------------------------
-- Shared trigger functions
-- ---------------------------------------------------------------------------

-- Keeps updated_at current.
create or replace function rentals.touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end
$$;

-- Keeps updated_at and updated_by current, for tables people edit.
create or replace function rentals.touch_actor()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce((select auth.uid()), new.updated_by);
  return new;
end
$$;

revoke all on function rentals.touch() from public, anon, authenticated;
revoke all on function rentals.touch_actor() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- profiles: one row per login
-- ---------------------------------------------------------------------------

create table if not exists rentals.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text,
  full_name text not null default '',
  mobile text not null default '',
  role text not null default 'tenant'
    constraint profiles_role_check check (role in ('tenant', 'employee', 'caretaker', 'staff', 'admin')),
  hr_role text not null default 'none'
    constraint profiles_hr_role_check check (hr_role in ('none', 'supervisor', 'hr', 'payroll')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  constraint profiles_full_name_length check (char_length(full_name) <= 200),
  constraint profiles_mobile_length check (char_length(mobile) <= 40)
);

create index if not exists profiles_role_idx on rentals.profiles (role);
create index if not exists profiles_email_idx on rentals.profiles (lower(email));

drop trigger if exists profiles_touch on rentals.profiles;
create trigger profiles_touch
  before update on rentals.profiles
  for each row execute function rentals.touch_actor();

-- ---------------------------------------------------------------------------
-- A profile for every new login, always as tenant.
-- Sign-up data is typed by the person, so only the name is taken from it.
-- A failure here must never block sign-up (the Auth service is shared with the
-- rest of the project): the app calls rentals.ensure_profile() as a fallback.
-- ---------------------------------------------------------------------------

create or replace function rentals.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    insert into rentals.profiles (id, email, full_name, created_by)
    values (
      new.id,
      new.email,
      left(coalesce(new.raw_user_meta_data ->> 'full_name', ''), 200),
      new.id
    )
    on conflict (id) do nothing;
  exception when others then
    raise warning 'rentals.handle_new_user: profile not created (%)', sqlstate;
  end;
  return new;
end
$$;

create or replace function rentals.handle_user_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  begin
    update rentals.profiles set email = new.email where id = new.id;
  exception when others then
    raise warning 'rentals.handle_user_email_change: email not copied (%)', sqlstate;
  end;
  return new;
end
$$;

revoke all on function rentals.handle_new_user() from public, anon, authenticated;
revoke all on function rentals.handle_user_email_change() from public, anon, authenticated;

drop trigger if exists rentals_on_auth_user_created on auth.users;
create trigger rentals_on_auth_user_created
  after insert on auth.users
  for each row execute function rentals.handle_new_user();

drop trigger if exists rentals_on_auth_user_email_changed on auth.users;
create trigger rentals_on_auth_user_email_changed
  after update of email on auth.users
  for each row
  when (old.email is distinct from new.email)
  execute function rentals.handle_user_email_change();

-- Logins that existed before this migration.
insert into rentals.profiles (id, email, created_by)
select u.id, u.email, u.id from auth.users u
on conflict (id) do nothing;

-- Fallback used by the app when a signed-in person has no profile row.
-- Takes no argument: it can only ever create the caller's own row, as tenant.
create or replace function rentals.ensure_profile()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    return;
  end if;
  insert into rentals.profiles (id, email, created_by)
  select u.id, u.email, u.id from auth.users u where u.id = v_uid
  on conflict (id) do nothing;
end
$$;

revoke all on function rentals.ensure_profile() from public, anon;
grant execute on function rentals.ensure_profile() to authenticated;

-- ---------------------------------------------------------------------------
-- Role helpers for policies.
--
-- Each answers only about the caller (auth.uid()); none takes a user id, so
-- none can be used to look anyone else up or to claim a role. They read the
-- profiles table, never a claim in the token. Security definer so that the
-- policies on profiles can use them without recursing into themselves.
-- (`current_role` is a reserved word in SQL, hence `auth_role`.)
-- ---------------------------------------------------------------------------

create or replace function rentals.auth_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.role from rentals.profiles p where p.id = (select auth.uid())
$$;

create or replace function rentals.auth_hr_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.hr_role from rentals.profiles p where p.id = (select auth.uid())
$$;

create or replace function rentals.is_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select p.role = 'admin' from rentals.profiles p where p.id = (select auth.uid())), false)
$$;

-- Office staff: role staff or admin.
create or replace function rentals.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.role in ('staff', 'admin') from rentals.profiles p where p.id = (select auth.uid())),
    false
  )
$$;

-- True when the caller holds the given hr_role. Admin implies every hr_role.
create or replace function rentals.has_hr_role(p_hr_role text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select p.role = 'admin' or (p.hr_role <> 'none' and p.hr_role = p_hr_role)
     from rentals.profiles p where p.id = (select auth.uid())),
    false
  )
$$;

revoke all on function rentals.auth_role() from public;
revoke all on function rentals.auth_hr_role() from public;
revoke all on function rentals.is_admin() from public;
revoke all on function rentals.is_staff() from public;
revoke all on function rentals.has_hr_role(text) from public;
grant execute on function rentals.auth_role() to anon, authenticated, app_rentals;
grant execute on function rentals.auth_hr_role() to anon, authenticated, app_rentals;
grant execute on function rentals.is_admin() to anon, authenticated, app_rentals;
grant execute on function rentals.is_staff() to anon, authenticated, app_rentals;
grant execute on function rentals.has_hr_role(text) to anon, authenticated, app_rentals;

-- ---------------------------------------------------------------------------
-- Row Level Security
--   tenant, employee, caretaker : read and edit (name, mobile) their own row
--   staff, admin                : read every row
--   nobody                      : insert, delete, or write role / hr_role / email
--                                 directly (roles change through
--                                 rentals.admin_set_role, migration 0003)
-- ---------------------------------------------------------------------------

alter table rentals.profiles enable row level security;

revoke all on rentals.profiles from public, anon, authenticated;
grant select on rentals.profiles to authenticated;
grant update (full_name, mobile) on rentals.profiles to authenticated;
grant select, insert, update on rentals.profiles to app_rentals;

drop policy if exists profiles_select_own on rentals.profiles;
create policy profiles_select_own on rentals.profiles
  for select to authenticated
  using (id = (select auth.uid()));

drop policy if exists profiles_select_office on rentals.profiles;
create policy profiles_select_office on rentals.profiles
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists profiles_update_own on rentals.profiles;
create policy profiles_update_own on rentals.profiles
  for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));
