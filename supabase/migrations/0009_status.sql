-- Triple R Rentals · build step 5 · status rules 2 to 9, status_log, and the
-- unique indexes of rule 7.
--
-- How a status changes, in one place:
--
--   * Nobody edits the status column. Signed-in people have no privilege on
--     it, and a trigger refuses any change that does not come through
--     rentals.status_apply(), whoever makes it.
--   * rentals.status_apply() is for rule code only (the privileged
--     connection and the functions below). It says what caused the change.
--   * rentals.set_status() is what the back office calls. It is the only way
--     to set a status by hand, and it enforces rules 3 and 5.
--   * A live reservation sets `reserved`, an active lease sets `occupied`
--     (rule 3), by triggers on those tables.
--   * A unit rented by the bed takes its status from its beds (rule 6).
--   * Every change writes one status_log row (rule 9), by trigger, so no
--     path can skip it.
--
-- IMPORTANT — `leases` and `reservations` are created here in their smallest
-- form: id, unit_id or bed_id, status, timestamps. That is all the unique
-- indexes of rule 7 and the "no active lease, no live hold" check of rule 5
-- need. Everything else about them (tenant, dates, rent, fee, booking code,
-- policies for tenants and staff, the screens) belongs to build steps 8, 9
-- and 13, which add their columns with new migrations. Until then nobody but
-- the privileged connection can read or write either table.

-- ---------------------------------------------------------------------------
-- status_log (rule 9). Append-only.
--
-- unit_id, bed_id and property_id carry no foreign key on purpose: the log
-- must survive the deletion of a draft made by mistake, and an append-only
-- table cannot take part in a cascade.
-- ---------------------------------------------------------------------------

create table if not exists rentals.status_log (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid,
  bed_id uuid,
  property_id uuid not null,
  old_status text,          -- null for the row written when the unit or bed was created
  new_status text not null,
  source text not null
    constraint status_log_source_check
    check (source in ('created', 'manual', 'lease', 'reservation', 'derived', 'ticket', 'system')),
  reason text not null default '',
  actor_id uuid,            -- the signed-in person; null for the system
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),  -- by convention; never changes
  constraint status_log_one_target check (num_nonnulls(unit_id, bed_id) = 1)
);

create index if not exists status_log_unit_idx on rentals.status_log (unit_id, created_at desc);
create index if not exists status_log_bed_idx on rentals.status_log (bed_id, created_at desc);

drop trigger if exists status_log_append_only on rentals.status_log;
create trigger status_log_append_only
  before update or delete on rentals.status_log
  for each row execute function rentals.refuse_change();

drop trigger if exists status_log_no_truncate on rentals.status_log;
create trigger status_log_no_truncate
  before truncate on rentals.status_log
  for each statement execute function rentals.refuse_change();

alter table rentals.status_log enable row level security;

revoke all on rentals.status_log from public, anon, authenticated;
grant select on rentals.status_log to authenticated;
grant select, insert on rentals.status_log to app_rentals;

-- staff, admin: read all.  caretaker: read those of their properties.  Nobody writes directly.
drop policy if exists status_log_select_office on rentals.status_log;
create policy status_log_select_office on rentals.status_log
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists status_log_select_caretaker on rentals.status_log;
create policy status_log_select_caretaker on rentals.status_log
  for select to authenticated
  using (rentals.is_assigned_to(property_id));

-- ---------------------------------------------------------------------------
-- The one door: rentals.status_apply()
--
-- It marks the transaction with what is causing the change, updates the row,
-- and puts the mark back as it was. The guard trigger below lets a status
-- change through only while the mark is set.
-- ---------------------------------------------------------------------------

create or replace function rentals.status_apply(
  p_unit_id uuid,
  p_bed_id uuid,
  p_status text,
  p_source text,
  p_reason text default '',
  p_available_from date default null
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_previous_source text := coalesce(current_setting('rentals.status_source', true), '');
  v_previous_reason text := coalesce(current_setting('rentals.status_reason', true), '');
  v_from date := case when p_status = 'notice' then p_available_from else null end;
  v_changed integer;
begin
  if num_nonnulls(p_unit_id, p_bed_id) <> 1 then
    raise exception 'A status belongs to one unit or one bed.' using errcode = '22023';
  end if;
  if coalesce(p_source, '') = '' then
    raise exception 'A status change must say what caused it.' using errcode = '22023';
  end if;

  perform set_config('rentals.status_source', p_source, true);
  perform set_config('rentals.status_reason', coalesce(p_reason, ''), true);
  if p_unit_id is not null then
    update rentals.units u set status = p_status, available_from = v_from
    where u.id = p_unit_id and (u.status <> p_status or u.available_from is distinct from v_from);
  else
    update rentals.beds b set status = p_status, available_from = v_from
    where b.id = p_bed_id and (b.status <> p_status or b.available_from is distinct from v_from);
  end if;
  get diagnostics v_changed = row_count;
  perform set_config('rentals.status_source', v_previous_source, true);
  perform set_config('rentals.status_reason', v_previous_reason, true);
  return v_changed > 0;
end
$$;

revoke all on function rentals.status_apply(uuid, uuid, text, text, text, date) from public, anon, authenticated;
grant execute on function rentals.status_apply(uuid, uuid, text, text, text, date) to app_rentals;

-- Refuses a status change that did not come through status_apply().
create or replace function rentals.status_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  v_source text := coalesce(current_setting('rentals.status_source', true), '');
begin
  if new.status = old.status and new.available_from is not distinct from old.available_from then
    return new;
  end if;
  if v_source = '' then
    raise exception 'A status is changed only through the status rules, never by editing the record.'
      using errcode = 'P0001';
  end if;
  if tg_table_name = 'units' then
    -- Rule 6: never stored by hand, or by a lease or a reservation.
    if new.rent_mode = 'by_bed' and v_source <> 'derived' then
      raise exception 'This unit is rented by the bed: its status follows its beds and is not set directly.'
        using errcode = 'P0001';
    end if;
  end if;
  if new.status <> 'notice' then
    new.available_from := null;
  end if;
  return new;
end
$$;

revoke all on function rentals.status_guard() from public, anon, authenticated;

drop trigger if exists units_status_guard on rentals.units;
create trigger units_status_guard
  before update on rentals.units
  for each row execute function rentals.status_guard();

drop trigger if exists beds_status_guard on rentals.beds;
create trigger beds_status_guard
  before update on rentals.beds
  for each row execute function rentals.status_guard();

-- Rule 9: one row per change, with what caused it and who did it.
create or replace function rentals.status_log_write()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property_id uuid;
begin
  if tg_table_name = 'units' then
    v_property_id := new.property_id;
  else
    select u.property_id into v_property_id from rentals.units u where u.id = new.unit_id;
  end if;
  insert into rentals.status_log (unit_id, bed_id, property_id, old_status, new_status, source, reason, actor_id)
  values (
    case when tg_table_name = 'units' then new.id end,
    case when tg_table_name = 'beds' then new.id end,
    v_property_id,
    case when tg_op = 'UPDATE' then old.status end,
    new.status,
    case when tg_op = 'INSERT' then 'created' else current_setting('rentals.status_source', true) end,
    case when tg_op = 'INSERT' then '' else coalesce(current_setting('rentals.status_reason', true), '') end,
    (select auth.uid())
  );
  return new;
end
$$;

revoke all on function rentals.status_log_write() from public, anon, authenticated;

drop trigger if exists units_status_log_insert on rentals.units;
create trigger units_status_log_insert
  after insert on rentals.units
  for each row execute function rentals.status_log_write();

drop trigger if exists units_status_log_update on rentals.units;
create trigger units_status_log_update
  after update on rentals.units
  for each row
  when (old.status is distinct from new.status)
  execute function rentals.status_log_write();

drop trigger if exists beds_status_log_insert on rentals.beds;
create trigger beds_status_log_insert
  after insert on rentals.beds
  for each row execute function rentals.status_log_write();

drop trigger if exists beds_status_log_update on rentals.beds;
create trigger beds_status_log_update
  after update on rentals.beds
  for each row
  when (old.status is distinct from new.status)
  execute function rentals.status_log_write();

-- The units and beds that existed before this file get their first log row.
insert into rentals.status_log (unit_id, property_id, old_status, new_status, source, created_at)
select u.id, u.property_id, null, u.status, 'created', u.created_at
from rentals.units u
where not exists (select 1 from rentals.status_log l where l.unit_id = u.id);

insert into rentals.status_log (bed_id, property_id, old_status, new_status, source, created_at)
select b.id, u.property_id, null, b.status, 'created', b.created_at
from rentals.beds b join rentals.units u on u.id = b.unit_id
where not exists (select 1 from rentals.status_log l where l.bed_id = b.id);

-- ---------------------------------------------------------------------------
-- Rule 6: the status of a unit rented by the bed is derived from its beds.
--
--   * Beds that are `draft` or `inactive` are not on offer and are not counted.
--     With none counted, the unit is `draft` (or `inactive` when every bed is).
--   * `occupied` when every counted bed is occupied.
--   * `available` when at least one bed is available.
--   * Otherwise the least-available state among its beds that are not
--     occupied: `maintenance`, then `reserved`, then `notice`.
-- ---------------------------------------------------------------------------

create or replace function rentals.status_derive_unit(p_unit_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rent_mode text;
  v_status text;
  v_from date;
begin
  select u.rent_mode into v_rent_mode from rentals.units u where u.id = p_unit_id for update;
  if v_rent_mode is distinct from 'by_bed' then
    return;
  end if;

  select
    case
      when count(*) filter (where b.status not in ('draft', 'inactive')) = 0 then
        case when count(*) > 0 and count(*) filter (where b.status = 'draft') = 0 then 'inactive' else 'draft' end
      when count(*) filter (where b.status not in ('draft', 'inactive', 'occupied')) = 0 then 'occupied'
      when count(*) filter (where b.status = 'available') > 0 then 'available'
      when count(*) filter (where b.status = 'maintenance') > 0 then 'maintenance'
      when count(*) filter (where b.status = 'reserved') > 0 then 'reserved'
      else 'notice'
    end,
    min(b.available_from) filter (where b.status = 'notice')
  into v_status, v_from
  from rentals.beds b
  where b.unit_id = p_unit_id;

  perform rentals.status_apply(p_unit_id, null, v_status, 'derived', 'Follows its beds', v_from);
end
$$;

revoke all on function rentals.status_derive_unit(uuid) from public, anon, authenticated;
grant execute on function rentals.status_derive_unit(uuid) to app_rentals;

create or replace function rentals.beds_derive_unit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    perform rentals.status_derive_unit(old.unit_id);
    return old;
  end if;
  perform rentals.status_derive_unit(new.unit_id);
  return new;
end
$$;

revoke all on function rentals.beds_derive_unit() from public, anon, authenticated;

drop trigger if exists beds_derive_unit on rentals.beds;
create trigger beds_derive_unit
  after insert or delete or update of status, available_from on rentals.beds
  for each row execute function rentals.beds_derive_unit();

-- Switching how a unit is rented.
create or replace function rentals.units_rent_mode_changed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_when = 'BEFORE' then
    -- Rule 1: a unit that was ever leased or held whole stays rented whole.
    if new.rent_mode = 'by_bed' and (
      exists (select 1 from rentals.leases l where l.unit_id = new.id)
      or exists (select 1 from rentals.reservations r where r.unit_id = new.id)
    ) then
      raise exception 'This unit has a lease or a reservation of its own, so it cannot be changed to rented by the bed.'
        using errcode = 'P0001';
    end if;
    return new;
  end if;
  if new.rent_mode = 'by_bed' then
    perform rentals.status_derive_unit(new.id);
  end if;
  return new;
end
$$;

revoke all on function rentals.units_rent_mode_changed() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- leases and reservations, in their smallest form (see the note at the top).
-- ---------------------------------------------------------------------------

create table if not exists rentals.leases (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid references rentals.units (id) on delete restrict,
  bed_id uuid references rentals.beds (id) on delete restrict,
  status text not null default 'draft'
    constraint leases_status_check check (status in ('draft', 'active', 'ended', 'cancelled')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint leases_one_target check (num_nonnulls(unit_id, bed_id) = 1)
);

create table if not exists rentals.reservations (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid references rentals.units (id) on delete restrict,
  bed_id uuid references rentals.beds (id) on delete restrict,
  status text not null
    constraint reservations_status_check
    check (status in ('pending_payment', 'active', 'converted', 'expired', 'cancelled', 'declined')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint reservations_one_target check (num_nonnulls(unit_id, bed_id) = 1)
);

-- Rule 7: at most one active lease and at most one live hold per unit or bed,
-- held by the database itself.
create unique index if not exists leases_one_active_per_unit on rentals.leases (unit_id) where status = 'active';
create unique index if not exists leases_one_active_per_bed on rentals.leases (bed_id) where status = 'active';
create unique index if not exists reservations_one_live_per_unit on rentals.reservations (unit_id)
  where status in ('pending_payment', 'active');
create unique index if not exists reservations_one_live_per_bed on rentals.reservations (bed_id)
  where status in ('pending_payment', 'active');

create index if not exists leases_unit_idx on rentals.leases (unit_id);
create index if not exists leases_bed_idx on rentals.leases (bed_id);
create index if not exists reservations_unit_idx on rentals.reservations (unit_id);
create index if not exists reservations_bed_idx on rentals.reservations (bed_id);

drop trigger if exists leases_touch on rentals.leases;
create trigger leases_touch
  before update on rentals.leases
  for each row execute function rentals.touch();

drop trigger if exists reservations_touch on rentals.reservations;
create trigger reservations_touch
  before update on rentals.reservations
  for each row execute function rentals.touch();

-- No policy for any signed-in role yet: with Row Level Security on and no
-- privilege granted, both tables answer only to the privileged connection.
alter table rentals.leases enable row level security;
alter table rentals.reservations enable row level security;

revoke all on rentals.leases from public, anon, authenticated;
revoke all on rentals.reservations from public, anon, authenticated;
grant select, insert, update on rentals.leases to app_rentals;
grant select, insert, update on rentals.reservations to app_rentals;

-- The rent-mode triggers, now that the two tables they read exist.
drop trigger if exists units_rent_mode_guard on rentals.units;
create trigger units_rent_mode_guard
  before update of rent_mode on rentals.units
  for each row
  when (old.rent_mode is distinct from new.rent_mode)
  execute function rentals.units_rent_mode_changed();

drop trigger if exists units_rent_mode_derive on rentals.units;
create trigger units_rent_mode_derive
  after update of rent_mode on rentals.units
  for each row
  when (old.rent_mode is distinct from new.rent_mode)
  execute function rentals.units_rent_mode_changed();

-- Rule 1: a unit rented by the bed is never leased or held itself. And a
-- lease or reservation stays on the unit or bed it was made for.
create or replace function rentals.rentable_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.unit_id is distinct from old.unit_id or new.bed_id is distinct from old.bed_id) then
    raise exception 'A lease or reservation cannot be moved to another unit or bed.' using errcode = 'P0001';
  end if;
  if tg_op = 'INSERT' and new.unit_id is not null
     and exists (select 1 from rentals.units u where u.id = new.unit_id and u.rent_mode = 'by_bed') then
    raise exception 'This unit is rented by the bed: only its beds can be leased or reserved.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.rentable_guard() from public, anon, authenticated;

drop trigger if exists leases_rentable_guard on rentals.leases;
create trigger leases_rentable_guard
  before insert or update on rentals.leases
  for each row execute function rentals.rentable_guard();

drop trigger if exists reservations_rentable_guard on rentals.reservations;
create trigger reservations_rentable_guard
  before insert or update on rentals.reservations
  for each row execute function rentals.rentable_guard();

-- Current status of a unit or bed, with the row locked, so two changes to
-- the same place wait for each other.
create or replace function rentals.status_locked(p_unit_id uuid, p_bed_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if p_unit_id is not null then
    select u.status into v_status from rentals.units u where u.id = p_unit_id for update;
  else
    select b.status into v_status from rentals.beds b where b.id = p_bed_id for update;
  end if;
  return v_status;
end
$$;

revoke all on function rentals.status_locked(uuid, uuid) from public, anon, authenticated;

-- Rules 3 and 8: a live reservation sets `reserved`; when it expires, is
-- declined or is cancelled, the place returns to `available` in the same
-- transaction. (`converted` changes nothing here: the lease sets `occupied`.)
create or replace function rentals.reservations_sync_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_was_live boolean := tg_op = 'UPDATE' and old.status in ('pending_payment', 'active');
  v_is_live boolean := new.status in ('pending_payment', 'active');
  v_status text;
begin
  if v_is_live and not v_was_live then
    v_status := rentals.status_locked(new.unit_id, new.bed_id);
    if v_status <> 'available' then
      raise exception 'This place cannot be reserved now: it is not available.' using errcode = 'P0001';
    end if;
    perform rentals.status_apply(new.unit_id, new.bed_id, 'reserved', 'reservation', 'Reservation made');
  elsif v_was_live and new.status in ('expired', 'cancelled', 'declined') then
    v_status := rentals.status_locked(new.unit_id, new.bed_id);
    if v_status = 'reserved' then
      perform rentals.status_apply(new.unit_id, new.bed_id, 'available', 'reservation', 'Reservation ' || new.status);
    end if;
  end if;
  return new;
end
$$;

revoke all on function rentals.reservations_sync_status() from public, anon, authenticated;

drop trigger if exists reservations_sync_status_insert on rentals.reservations;
create trigger reservations_sync_status_insert
  after insert on rentals.reservations
  for each row execute function rentals.reservations_sync_status();

drop trigger if exists reservations_sync_status_update on rentals.reservations;
create trigger reservations_sync_status_update
  after update of status on rentals.reservations
  for each row
  when (old.status is distinct from new.status)
  execute function rentals.reservations_sync_status();

-- Rule 3: an active lease sets `occupied`. When a lease stops being active
-- the place returns to `available`; build steps 9 and 16 refine that
-- (rule 19: `maintenance` when a blocking ticket is open) by replacing this
-- function.
create or replace function rentals.leases_sync_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_was_active boolean := tg_op = 'UPDATE' and old.status = 'active';
  v_status text;
begin
  if new.status = 'active' and not v_was_active then
    perform rentals.status_locked(new.unit_id, new.bed_id);
    perform rentals.status_apply(new.unit_id, new.bed_id, 'occupied', 'lease', 'Lease activated');
  elsif v_was_active and new.status <> 'active' then
    v_status := rentals.status_locked(new.unit_id, new.bed_id);
    if v_status in ('occupied', 'notice') then
      perform rentals.status_apply(new.unit_id, new.bed_id, 'available', 'lease', 'Lease ' || new.status);
    end if;
  end if;
  return new;
end
$$;

revoke all on function rentals.leases_sync_status() from public, anon, authenticated;

drop trigger if exists leases_sync_status_insert on rentals.leases;
create trigger leases_sync_status_insert
  after insert on rentals.leases
  for each row execute function rentals.leases_sync_status();

drop trigger if exists leases_sync_status_update on rentals.leases;
create trigger leases_sync_status_update
  after update of status on rentals.leases
  for each row
  when (old.status is distinct from new.status)
  execute function rentals.leases_sync_status();

-- ---------------------------------------------------------------------------
-- Rules 3 and 5: setting a status by hand.
--
-- Office staff only (staff, admin). Only draft, available, maintenance and
-- inactive. A reason is required. Refused while there is an active lease or
-- a live hold. Written to audit_log (rule 26) and to status_log (rule 9).
-- ---------------------------------------------------------------------------

create or replace function rentals.set_status(p_unit_id uuid, p_bed_id uuid, p_status text, p_reason text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_old text;
  v_rent_mode text;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can set a status.' using errcode = '42501';
  end if;
  if num_nonnulls(p_unit_id, p_bed_id) <> 1 then
    raise exception 'Choose one unit or one bed.' using errcode = '22023';
  end if;
  -- Rule 3
  if p_status in ('occupied', 'reserved') then
    raise exception 'Occupied is set only by an active lease, and Reserved only by a reservation. Neither is set by hand.'
      using errcode = 'P0001';
  end if;
  -- Rule 5
  if p_status is null or p_status not in ('draft', 'available', 'maintenance', 'inactive') then
    raise exception 'By hand, a status can be set to Draft, Available, Maintenance or Inactive only.' using errcode = 'P0001';
  end if;
  if char_length(v_reason) < 3 then
    raise exception 'Give a reason for the change.' using errcode = 'P0001';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Keep the reason to 500 characters or fewer.' using errcode = 'P0001';
  end if;

  if p_unit_id is not null then
    select u.status, u.rent_mode into v_old, v_rent_mode from rentals.units u where u.id = p_unit_id for update;
  else
    select b.status into v_old from rentals.beds b where b.id = p_bed_id for update;
  end if;
  if v_old is null then
    raise exception 'That unit or bed does not exist.' using errcode = 'P0002';
  end if;
  -- Rule 6
  if v_rent_mode = 'by_bed' then
    raise exception 'This unit is rented by the bed: its status follows its beds. Set the status of a bed instead.'
      using errcode = 'P0001';
  end if;
  if exists (
    select 1 from rentals.leases l
    where l.status = 'active' and ((p_unit_id is not null and l.unit_id = p_unit_id) or (p_bed_id is not null and l.bed_id = p_bed_id))
  ) then
    raise exception 'There is an active lease on it, so its status cannot be set by hand.' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from rentals.reservations r
    where r.status in ('pending_payment', 'active')
      and ((p_unit_id is not null and r.unit_id = p_unit_id) or (p_bed_id is not null and r.bed_id = p_bed_id))
  ) then
    raise exception 'There is a live hold on it, so its status cannot be set by hand.' using errcode = 'P0001';
  end if;
  if v_old = p_status then
    raise exception 'It already has that status.' using errcode = 'P0001';
  end if;

  perform rentals.status_apply(p_unit_id, p_bed_id, p_status, 'manual', v_reason);
  perform rentals.audit_write(
    case when p_unit_id is not null then 'unit.status_set' else 'bed.status_set' end,
    case when p_unit_id is not null then 'units' else 'beds' end,
    coalesce(p_unit_id, p_bed_id)::text,
    jsonb_build_object('status', v_old),
    jsonb_build_object('status', p_status),
    v_reason
  );
  return p_status;
end
$$;

revoke all on function rentals.set_status(uuid, uuid, text, text) from public, anon;
grant execute on function rentals.set_status(uuid, uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 12: a unit or bed with any history cannot be deleted, only set
-- inactive. History today is a lease or a reservation; charges and tickets
-- add their own foreign keys in later steps. Office staff may delete one
-- that has none and is not published. The deletion is audited.
-- ---------------------------------------------------------------------------

create or replace function rentals.inventory_guard_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'units' then
    if exists (
      select 1 from rentals.leases l
      where l.unit_id = old.id or l.bed_id in (select b.id from rentals.beds b where b.unit_id = old.id)
    ) or exists (
      select 1 from rentals.reservations r
      where r.unit_id = old.id or r.bed_id in (select b.id from rentals.beds b where b.unit_id = old.id)
    ) then
      raise exception 'This unit has a lease or a reservation in its history, so it cannot be deleted. Set it to Inactive instead.'
        using errcode = 'P0001';
    end if;
  else
    if exists (select 1 from rentals.leases l where l.bed_id = old.id)
       or exists (select 1 from rentals.reservations r where r.bed_id = old.id) then
      raise exception 'This bed has a lease or a reservation in its history, so it cannot be deleted. Set it to Inactive instead.'
        using errcode = 'P0001';
    end if;
  end if;
  if old.published then
    raise exception 'Unpublish it before deleting it.' using errcode = 'P0001';
  end if;
  perform rentals.audit_write(
    case tg_table_name when 'units' then 'unit.deleted' else 'bed.deleted' end,
    tg_table_name, old.id::text,
    jsonb_build_object('code', old.code, 'status', old.status), null
  );
  return old;
end
$$;

revoke all on function rentals.inventory_guard_delete() from public, anon, authenticated;

drop trigger if exists units_guard_delete on rentals.units;
create trigger units_guard_delete
  before delete on rentals.units
  for each row execute function rentals.inventory_guard_delete();

drop trigger if exists beds_guard_delete on rentals.beds;
create trigger beds_guard_delete
  before delete on rentals.beds
  for each row execute function rentals.inventory_guard_delete();

grant delete on rentals.units to authenticated;
grant delete on rentals.beds to authenticated;

drop policy if exists units_delete_office on rentals.units;
create policy units_delete_office on rentals.units
  for delete to authenticated
  using ((select rentals.is_staff()));

drop policy if exists beds_delete_office on rentals.beds;
create policy beds_delete_office on rentals.beds
  for delete to authenticated
  using ((select rentals.is_staff()));
