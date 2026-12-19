-- Triple R Rentals · build step 3 · property_staff, and the least of
-- `properties` it needs.
--
-- property_staff says which caretaker looks after which property; it is the
-- only thing that grants caretaker access (SPEC §4). It needs a foreign key to
-- properties, so the properties table is created here with id and name only.
-- Build step 4 adds its other columns (owner, kind, address, …) with
-- `alter table … add column`, and decides who may delete a property.

create or replace function rentals.stamp_insert()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.created_by := coalesce((select auth.uid()), new.created_by);
  new.updated_by := new.created_by;
  return new;
end
$$;

revoke all on function rentals.stamp_insert() from public, anon, authenticated;

create table if not exists rentals.properties (
  id uuid primary key default gen_random_uuid(),
  name text not null constraint properties_name_check check (char_length(btrim(name)) between 1 and 200),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid
);

drop trigger if exists properties_stamp on rentals.properties;
create trigger properties_stamp
  before insert on rentals.properties
  for each row execute function rentals.stamp_insert();

drop trigger if exists properties_touch on rentals.properties;
create trigger properties_touch
  before update on rentals.properties
  for each row execute function rentals.touch_actor();

create table if not exists rentals.property_staff (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references rentals.properties (id) on delete cascade,
  profile_id uuid not null references rentals.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  constraint property_staff_unique unique (property_id, profile_id)
);

create index if not exists property_staff_profile_idx on rentals.property_staff (profile_id);

drop trigger if exists property_staff_stamp on rentals.property_staff;
create trigger property_staff_stamp
  before insert on rentals.property_staff
  for each row execute function rentals.stamp_insert();

-- Only a caretaker can be assigned.
create or replace function rentals.property_staff_check_caretaker()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not exists (select 1 from rentals.profiles p where p.id = new.profile_id and p.role = 'caretaker') then
    raise exception 'Only a caretaker can be assigned to a property. Set the person''s role to caretaker first.'
      using errcode = 'P0001';
  end if;
  return new;
end
$$;

create or replace function rentals.property_staff_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform rentals.audit_write(
      'property_staff.assigned', 'property_staff', new.id::text, null,
      jsonb_build_object('property_id', new.property_id, 'profile_id', new.profile_id)
    );
    return new;
  end if;
  perform rentals.audit_write(
    'property_staff.removed', 'property_staff', old.id::text,
    jsonb_build_object('property_id', old.property_id, 'profile_id', old.profile_id), null
  );
  return old;
end
$$;

revoke all on function rentals.property_staff_check_caretaker() from public, anon, authenticated;
revoke all on function rentals.property_staff_audit() from public, anon, authenticated;

drop trigger if exists property_staff_check_caretaker on rentals.property_staff;
create trigger property_staff_check_caretaker
  before insert on rentals.property_staff
  for each row execute function rentals.property_staff_check_caretaker();

drop trigger if exists property_staff_audit on rentals.property_staff;
create trigger property_staff_audit
  after insert or delete on rentals.property_staff
  for each row execute function rentals.property_staff_audit();

-- True when the caller is a caretaker assigned to the property. Answers for
-- the caller only. A leftover assignment gives nothing to someone whose role
-- is no longer caretaker.
create or replace function rentals.is_assigned_to(p_property_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from rentals.property_staff ps
    join rentals.profiles p on p.id = ps.profile_id
    where ps.profile_id = (select auth.uid())
      and ps.property_id = p_property_id
      and p.role = 'caretaker'
  )
$$;

revoke all on function rentals.is_assigned_to(uuid) from public;
grant execute on function rentals.is_assigned_to(uuid) to anon, authenticated, app_rentals;

-- Row Level Security: properties
--   staff, admin : read all, add, edit
--   caretaker    : read the properties they are assigned to
--   others       : nothing (the public listing pages arrive with build step 6)
--   delete       : nobody yet (decided in build step 4)
alter table rentals.properties enable row level security;

revoke all on rentals.properties from public, anon, authenticated;
grant select, insert, update on rentals.properties to authenticated;
grant select, insert, update, delete on rentals.properties to app_rentals;

drop policy if exists properties_select_office on rentals.properties;
create policy properties_select_office on rentals.properties
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists properties_select_caretaker on rentals.properties;
create policy properties_select_caretaker on rentals.properties
  for select to authenticated
  using (rentals.is_assigned_to(id));

drop policy if exists properties_insert_office on rentals.properties;
create policy properties_insert_office on rentals.properties
  for insert to authenticated
  with check ((select rentals.is_staff()));

drop policy if exists properties_update_office on rentals.properties;
create policy properties_update_office on rentals.properties
  for update to authenticated
  using ((select rentals.is_staff()))
  with check ((select rentals.is_staff()));

-- Row Level Security: property_staff
--   staff, admin : read all
--   caretaker    : read their own assignments
--   admin        : assign and remove (rows are never edited in place)
alter table rentals.property_staff enable row level security;

revoke all on rentals.property_staff from public, anon, authenticated;
grant select, insert, delete on rentals.property_staff to authenticated;
grant select, insert, delete on rentals.property_staff to app_rentals;

drop policy if exists property_staff_select_office on rentals.property_staff;
create policy property_staff_select_office on rentals.property_staff
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists property_staff_select_own on rentals.property_staff;
create policy property_staff_select_own on rentals.property_staff
  for select to authenticated
  using (profile_id = (select auth.uid()) and (select rentals.auth_role()) = 'caretaker');

drop policy if exists property_staff_insert_admin on rentals.property_staff;
create policy property_staff_insert_admin on rentals.property_staff
  for insert to authenticated
  with check ((select rentals.is_admin()));

drop policy if exists property_staff_delete_admin on rentals.property_staff;
create policy property_staff_delete_admin on rentals.property_staff
  for delete to authenticated
  using ((select rentals.is_admin()));
