-- Triple R Rentals · build step 4 · inventory: owners, properties (in full),
-- units, beds, unit_media. SPEC §5.2, rules 1, 2, 11, 12.
--
-- No business data is created here: no property, unit, price or address.
--
-- What this file leaves for later files:
--   * status changes, status_log, deleting a unit or bed  → 0009 (build step 5)
--   * what a visitor may read                              → 0010 (build step 6)
-- Until 0009 the status column can be read but changed by nobody.

-- ---------------------------------------------------------------------------
-- owners: who owns a property. For reports only (SPEC §3.2). Office staff only.
-- ---------------------------------------------------------------------------

create table if not exists rentals.owners (
  id uuid primary key default gen_random_uuid(),
  name text not null constraint owners_name_check check (char_length(btrim(name)) between 1 and 200),
  contact text not null default '' constraint owners_contact_length check (char_length(contact) <= 500),
  notes text not null default '' constraint owners_notes_length check (char_length(notes) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid
);

drop trigger if exists owners_stamp on rentals.owners;
create trigger owners_stamp
  before insert on rentals.owners
  for each row execute function rentals.stamp_insert();

drop trigger if exists owners_touch on rentals.owners;
create trigger owners_touch
  before update on rentals.owners
  for each row execute function rentals.touch_actor();

alter table rentals.owners enable row level security;

revoke all on rentals.owners from public, anon, authenticated;
grant select, insert, update, delete on rentals.owners to authenticated;
grant select, insert, update, delete on rentals.owners to app_rentals;

-- staff, admin: read, add, edit.  admin: delete (refused while a property names the owner).
-- caretaker, employee, tenant, visitor: nothing.
drop policy if exists owners_select_office on rentals.owners;
create policy owners_select_office on rentals.owners
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists owners_insert_office on rentals.owners;
create policy owners_insert_office on rentals.owners
  for insert to authenticated
  with check ((select rentals.is_staff()));

drop policy if exists owners_update_office on rentals.owners;
create policy owners_update_office on rentals.owners
  for update to authenticated
  using ((select rentals.is_staff()))
  with check ((select rentals.is_staff()));

drop policy if exists owners_delete_admin on rentals.owners;
create policy owners_delete_admin on rentals.owners
  for delete to authenticated
  using ((select rentals.is_admin()));

-- ---------------------------------------------------------------------------
-- properties: the rest of the table started in 0006.
--
-- owner_id and internal_notes are private. Staff and assigned caretakers read
-- the whole row; a visitor is given neither column (0010).
-- ---------------------------------------------------------------------------

alter table rentals.properties add column if not exists owner_id uuid;
alter table rentals.properties add column if not exists kind text not null default 'residential';
alter table rentals.properties add column if not exists address text not null default '';
alter table rentals.properties add column if not exists area text not null default '';
alter table rentals.properties add column if not exists area_slug text
  generated always as (trim(both '-' from regexp_replace(lower(btrim(area)), '[^a-z0-9]+', '-', 'g'))) stored;
alter table rentals.properties add column if not exists latitude numeric(9, 6);
alter table rentals.properties add column if not exists longitude numeric(9, 6);
alter table rentals.properties add column if not exists house_rules text not null default '';
alter table rentals.properties add column if not exists internal_notes text not null default '';

alter table rentals.properties drop constraint if exists properties_owner_fk;
alter table rentals.properties add constraint properties_owner_fk
  foreign key (owner_id) references rentals.owners (id) on delete restrict;

alter table rentals.properties drop constraint if exists properties_kind_check;
alter table rentals.properties add constraint properties_kind_check
  check (kind in ('residential', 'commercial', 'mixed'));

alter table rentals.properties drop constraint if exists properties_text_lengths;
alter table rentals.properties add constraint properties_text_lengths
  check (
    char_length(address) <= 500 and char_length(area) <= 100
    and char_length(house_rules) <= 5000 and char_length(internal_notes) <= 2000
  );

-- The map point is both numbers or neither.
alter table rentals.properties drop constraint if exists properties_map_point_check;
alter table rentals.properties add constraint properties_map_point_check
  check (
    (latitude is null and longitude is null)
    or (latitude is not null and longitude is not null
        and latitude between -90 and 90 and longitude between -180 and 180)
  );

create index if not exists properties_owner_idx on rentals.properties (owner_id);
create index if not exists properties_area_slug_idx on rentals.properties (area_slug);

-- Deleting a property: admin only, and only while it has no units. There is
-- still no delete privilege on the table for signed-in people; this function
-- is the one way.
create or replace function rentals.delete_property(p_property_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.properties%rowtype;
begin
  if (select auth.uid()) is null or not (select rentals.is_admin()) then
    raise exception 'Only an admin can delete a property.' using errcode = '42501';
  end if;
  select * into v_row from rentals.properties p where p.id = p_property_id for update;
  if not found then
    raise exception 'That property does not exist.' using errcode = 'P0002';
  end if;
  if exists (select 1 from rentals.units u where u.property_id = p_property_id) then
    raise exception 'This property still has units. Delete or move out its units first.' using errcode = 'P0001';
  end if;
  delete from rentals.properties p where p.id = p_property_id;
  perform rentals.audit_write(
    'property.deleted', 'properties', p_property_id::text,
    jsonb_build_object('name', v_row.name, 'area', v_row.area), null
  );
end
$$;

revoke all on function rentals.delete_property(uuid) from public, anon;
grant execute on function rentals.delete_property(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- units
-- ---------------------------------------------------------------------------

create table if not exists rentals.units (
  id uuid primary key default gen_random_uuid(),
  property_id uuid not null references rentals.properties (id) on delete restrict,
  code text not null constraint units_code_check check (code ~ '^[A-Za-z0-9][A-Za-z0-9 ._-]{0,29}$'),
  name text not null constraint units_name_check check (char_length(btrim(name)) between 1 and 200),
  type text not null constraint units_type_check check (type in ('house', 'apartment', 'room', 'commercial')),
  rent_mode text not null default 'whole' constraint units_rent_mode_check check (rent_mode in ('whole', 'by_bed')),
  floor_area_sqm numeric(8, 2) constraint units_floor_area_check check (floor_area_sqm > 0),
  capacity integer constraint units_capacity_check check (capacity between 1 and 500),
  description text not null default '' constraint units_description_length check (char_length(description) <= 5000),
  inclusions text not null default '' constraint units_inclusions_length check (char_length(inclusions) <= 2000),
  monthly_rent_centavos bigint constraint units_rent_check check (monthly_rent_centavos >= 0),
  deposit_months integer not null default 0 constraint units_deposit_months_check check (deposit_months between 0 and 24),
  advance_months integer not null default 0 constraint units_advance_months_check check (advance_months between 0 and 24),
  holding_fee_centavos bigint not null default 0,
  bookable_online boolean not null default false,
  -- Rule 2: exactly one status, from this list.
  status text not null default 'draft'
    constraint units_status_check check (status in ('draft', 'available', 'reserved', 'occupied', 'notice', 'maintenance', 'inactive')),
  available_from date,
  published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  -- The holding fee is later credited to the first rent charge (rule 35), so it
  -- cannot be more than one month's rent.
  constraint units_holding_fee_check check (
    holding_fee_centavos >= 0
    and (holding_fee_centavos = 0 or (monthly_rent_centavos is not null and holding_fee_centavos <= monthly_rent_centavos))
  ),
  -- A commercial space is rented whole.
  constraint units_commercial_whole_check check (rent_mode = 'whole' or type <> 'commercial')
);

create unique index if not exists units_property_code_unique on rentals.units (property_id, lower(code));
create index if not exists units_status_idx on rentals.units (status);

drop trigger if exists units_stamp on rentals.units;
create trigger units_stamp
  before insert on rentals.units
  for each row execute function rentals.stamp_insert();

drop trigger if exists units_touch on rentals.units;
create trigger units_touch
  before update on rentals.units
  for each row execute function rentals.touch_actor();

-- ---------------------------------------------------------------------------
-- beds
-- ---------------------------------------------------------------------------

create table if not exists rentals.beds (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references rentals.units (id) on delete cascade,
  code text not null constraint beds_code_check check (code ~ '^[A-Za-z0-9][A-Za-z0-9 ._-]{0,29}$'),
  label text not null constraint beds_label_check check (char_length(btrim(label)) between 1 and 200),
  monthly_rent_centavos bigint constraint beds_rent_check check (monthly_rent_centavos >= 0),
  deposit_months integer not null default 0 constraint beds_deposit_months_check check (deposit_months between 0 and 24),
  advance_months integer not null default 0 constraint beds_advance_months_check check (advance_months between 0 and 24),
  holding_fee_centavos bigint not null default 0,
  bookable_online boolean not null default false,
  status text not null default 'draft'
    constraint beds_status_check check (status in ('draft', 'available', 'reserved', 'occupied', 'notice', 'maintenance', 'inactive')),
  available_from date,
  published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  constraint beds_holding_fee_check check (
    holding_fee_centavos >= 0
    and (holding_fee_centavos = 0 or (monthly_rent_centavos is not null and holding_fee_centavos <= monthly_rent_centavos))
  )
);

create unique index if not exists beds_unit_code_unique on rentals.beds (unit_id, lower(code));
create index if not exists beds_status_idx on rentals.beds (status);

drop trigger if exists beds_stamp on rentals.beds;
create trigger beds_stamp
  before insert on rentals.beds
  for each row execute function rentals.stamp_insert();

drop trigger if exists beds_touch on rentals.beds;
create trigger beds_touch
  before update on rentals.beds
  for each row execute function rentals.touch_actor();

-- ---------------------------------------------------------------------------
-- unit_media: photos of a unit or of a bed, kept in bucket rentals-public.
-- `path` is the object name in the bucket; `thumb_path` a smaller copy for lists.
-- ---------------------------------------------------------------------------

create table if not exists rentals.unit_media (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid references rentals.units (id) on delete cascade,
  bed_id uuid references rentals.beds (id) on delete cascade,
  path text not null constraint unit_media_path_unique unique
    constraint unit_media_path_check check (path ~ '^[0-9a-f-]{36}/photos/[0-9a-f-]{36}\.(jpg|png|webp)$'),
  thumb_path text
    constraint unit_media_thumb_path_check check (thumb_path ~ '^[0-9a-f-]{36}/thumbs/[0-9a-f-]{36}\.(jpg|png|webp)$'),
  caption text not null default '' constraint unit_media_caption_length check (char_length(caption) <= 200),
  sort_order integer not null default 0,
  is_cover boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  constraint unit_media_one_parent check (num_nonnulls(unit_id, bed_id) = 1)
);

create index if not exists unit_media_unit_idx on rentals.unit_media (unit_id, sort_order);
create index if not exists unit_media_bed_idx on rentals.unit_media (bed_id, sort_order);
create unique index if not exists unit_media_unit_cover_unique on rentals.unit_media (unit_id) where is_cover;
create unique index if not exists unit_media_bed_cover_unique on rentals.unit_media (bed_id) where is_cover;

drop trigger if exists unit_media_stamp on rentals.unit_media;
create trigger unit_media_stamp
  before insert on rentals.unit_media
  for each row execute function rentals.stamp_insert();

drop trigger if exists unit_media_touch on rentals.unit_media;
create trigger unit_media_touch
  before update on rentals.unit_media
  for each row execute function rentals.touch_actor();

-- ---------------------------------------------------------------------------
-- Which property a unit or a bed belongs to. Used by the caretaker policies.
-- ---------------------------------------------------------------------------

create or replace function rentals.unit_property(p_unit_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.property_id from rentals.units u where u.id = p_unit_id
$$;

create or replace function rentals.bed_property(p_bed_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.property_id from rentals.beds b join rentals.units u on u.id = b.unit_id where b.id = p_bed_id
$$;

revoke all on function rentals.unit_property(uuid) from public, anon;
revoke all on function rentals.bed_property(uuid) from public, anon;
grant execute on function rentals.unit_property(uuid) to authenticated, app_rentals;
grant execute on function rentals.bed_property(uuid) to authenticated, app_rentals;

-- ---------------------------------------------------------------------------
-- Rules 1 and 12 on units
-- ---------------------------------------------------------------------------

create or replace function rentals.units_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    -- A new unit always starts as a draft, whatever was sent.
    new.status := 'draft';
    new.available_from := null;
  else
    if new.property_id <> old.property_id then
      raise exception 'A unit cannot be moved to another property.' using errcode = 'P0001';
    end if;
    -- Rule 1: a unit is rented whole or by the bed, never both.
    if new.rent_mode = 'whole' and old.rent_mode = 'by_bed'
       and exists (select 1 from rentals.beds b where b.unit_id = new.id) then
      raise exception 'This unit has beds, so it is rented by the bed. Delete its beds before renting it whole.'
        using errcode = 'P0001';
    end if;
  end if;

  -- Rule 12: no listing without a description, a photo and (when rented whole) a rent.
  if new.published then
    if btrim(new.description) = '' then
      raise exception 'Cannot publish: add a description first.' using errcode = 'P0001';
    end if;
    if new.rent_mode = 'whole' and coalesce(new.monthly_rent_centavos, 0) <= 0 then
      raise exception 'Cannot publish: set the monthly rent first.' using errcode = 'P0001';
    end if;
    if tg_op = 'INSERT' or not exists (select 1 from rentals.unit_media m where m.unit_id = new.id) then
      raise exception 'Cannot publish: add at least one photo first.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end
$$;

revoke all on function rentals.units_guard() from public, anon, authenticated;

drop trigger if exists units_guard on rentals.units;
create trigger units_guard
  before insert or update on rentals.units
  for each row execute function rentals.units_guard();

-- ---------------------------------------------------------------------------
-- Rules 1 and 12 on beds
-- ---------------------------------------------------------------------------

create or replace function rentals.beds_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rent_mode text;
begin
  if tg_op = 'INSERT' then
    new.status := 'draft';
    new.available_from := null;
  elsif new.unit_id <> old.unit_id then
    raise exception 'A bed cannot be moved to another unit.' using errcode = 'P0001';
  end if;

  -- Rule 1: only a unit rented by the bed has beds.
  if tg_op = 'INSERT' then
    select u.rent_mode into v_rent_mode from rentals.units u where u.id = new.unit_id;
    if v_rent_mode is distinct from 'by_bed' then
      raise exception 'This unit is rented whole. Change it to "rented by the bed" before adding beds.'
        using errcode = 'P0001';
    end if;
  end if;

  -- Rule 12. A bed is shown with its unit's description, and with its own
  -- photos or its unit's.
  if new.published then
    if coalesce(new.monthly_rent_centavos, 0) <= 0 then
      raise exception 'Cannot publish: set the monthly rent first.' using errcode = 'P0001';
    end if;
    if not exists (select 1 from rentals.units u where u.id = new.unit_id and btrim(u.description) <> '') then
      raise exception 'Cannot publish: add a description to the unit first.' using errcode = 'P0001';
    end if;
    if not exists (
      select 1 from rentals.unit_media m
      where m.unit_id = new.unit_id or (tg_op = 'UPDATE' and m.bed_id = new.id)
    ) then
      raise exception 'Cannot publish: add at least one photo first, of the bed or of its unit.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end
$$;

revoke all on function rentals.beds_guard() from public, anon, authenticated;

drop trigger if exists beds_guard on rentals.beds;
create trigger beds_guard
  before insert or update on rentals.beds
  for each row execute function rentals.beds_guard();

-- A unit's description cannot be emptied while one of its beds is published.
create or replace function rentals.units_guard_bed_listings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if btrim(new.description) = '' and btrim(old.description) <> ''
     and exists (select 1 from rentals.beds b where b.unit_id = new.id and b.published) then
    raise exception 'A published bed uses this description. Unpublish the beds before removing it.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.units_guard_bed_listings() from public, anon, authenticated;

drop trigger if exists units_guard_bed_listings on rentals.units;
create trigger units_guard_bed_listings
  before update of description on rentals.units
  for each row execute function rentals.units_guard_bed_listings();

-- ---------------------------------------------------------------------------
-- Rule 11 and rule 26: rent, deposit months, advance months and holding fee
-- live on the unit or bed, and every change to them is written to audit_log.
-- Nothing here reaches into a lease or a booking: those keep their own copy
-- of the terms from the moment they are made (build steps 8, 9 and 13).
-- ---------------------------------------------------------------------------

create or replace function rentals.terms_audit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform rentals.audit_write(
    case tg_table_name when 'units' then 'unit.terms_changed' else 'bed.terms_changed' end,
    tg_table_name, new.id::text,
    jsonb_build_object(
      'monthly_rent_centavos', old.monthly_rent_centavos, 'deposit_months', old.deposit_months,
      'advance_months', old.advance_months, 'holding_fee_centavos', old.holding_fee_centavos),
    jsonb_build_object(
      'monthly_rent_centavos', new.monthly_rent_centavos, 'deposit_months', new.deposit_months,
      'advance_months', new.advance_months, 'holding_fee_centavos', new.holding_fee_centavos)
  );
  return new;
end
$$;

revoke all on function rentals.terms_audit() from public, anon, authenticated;

drop trigger if exists units_terms_audit on rentals.units;
create trigger units_terms_audit
  after update on rentals.units
  for each row
  when (
    old.monthly_rent_centavos is distinct from new.monthly_rent_centavos
    or old.deposit_months is distinct from new.deposit_months
    or old.advance_months is distinct from new.advance_months
    or old.holding_fee_centavos is distinct from new.holding_fee_centavos
  )
  execute function rentals.terms_audit();

drop trigger if exists beds_terms_audit on rentals.beds;
create trigger beds_terms_audit
  after update on rentals.beds
  for each row
  when (
    old.monthly_rent_centavos is distinct from new.monthly_rent_centavos
    or old.deposit_months is distinct from new.deposit_months
    or old.advance_months is distinct from new.advance_months
    or old.holding_fee_centavos is distinct from new.holding_fee_centavos
  )
  execute function rentals.terms_audit();

-- ---------------------------------------------------------------------------
-- unit_media rules: one cover per unit or bed; the last photo of a published
-- listing cannot be deleted (rule 12); a deleted photo is audited (rule 26).
-- ---------------------------------------------------------------------------

create or replace function rentals.unit_media_cover()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and (new.unit_id is distinct from old.unit_id or new.bed_id is distinct from old.bed_id) then
    raise exception 'A photo cannot be moved to another unit or bed.' using errcode = 'P0001';
  end if;
  -- The first photo is the cover.
  if tg_op = 'INSERT' and not new.is_cover and not exists (
    select 1 from rentals.unit_media m
    where (new.unit_id is not null and m.unit_id = new.unit_id) or (new.bed_id is not null and m.bed_id = new.bed_id)
  ) then
    new.is_cover := true;
  end if;
  -- Choosing a cover takes the flag off the one before.
  if new.is_cover and (tg_op = 'INSERT' or not old.is_cover) then
    update rentals.unit_media m set is_cover = false
    where m.is_cover and m.id <> new.id
      and ((new.unit_id is not null and m.unit_id = new.unit_id) or (new.bed_id is not null and m.bed_id = new.bed_id));
  end if;
  return new;
end
$$;

revoke all on function rentals.unit_media_cover() from public, anon, authenticated;

drop trigger if exists unit_media_cover on rentals.unit_media;
create trigger unit_media_cover
  before insert or update on rentals.unit_media
  for each row execute function rentals.unit_media_cover();

create or replace function rentals.unit_media_after_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_unit_id uuid;
begin
  if old.unit_id is not null then
    select u.id into v_unit_id from rentals.units u where u.id = old.unit_id;
  else
    select b.unit_id into v_unit_id from rentals.beds b where b.id = old.bed_id;
  end if;
  -- The unit or bed itself is being deleted: nothing to check.
  if v_unit_id is null then
    return old;
  end if;

  if exists (
    select 1 from rentals.units u
    where u.id = v_unit_id and u.published
      and not exists (select 1 from rentals.unit_media m where m.unit_id = u.id)
  ) or exists (
    select 1 from rentals.beds b
    where b.unit_id = v_unit_id and b.published
      and not exists (select 1 from rentals.unit_media m where m.bed_id = b.id or m.unit_id = v_unit_id)
  ) then
    raise exception 'A published listing needs at least one photo. Add another photo or unpublish it first.'
      using errcode = 'P0001';
  end if;

  -- If the cover went, the first photo left becomes the cover.
  if old.is_cover then
    update rentals.unit_media m set is_cover = true
    where m.id = (
      select n.id from rentals.unit_media n
      where (old.unit_id is not null and n.unit_id = old.unit_id) or (old.bed_id is not null and n.bed_id = old.bed_id)
      order by n.sort_order, n.created_at, n.id
      limit 1
    );
  end if;

  perform rentals.audit_write(
    'unit_media.deleted', 'unit_media', old.id::text,
    jsonb_build_object('unit_id', old.unit_id, 'bed_id', old.bed_id, 'path', old.path, 'caption', old.caption),
    null
  );
  return old;
end
$$;

revoke all on function rentals.unit_media_after_delete() from public, anon, authenticated;

drop trigger if exists unit_media_after_delete on rentals.unit_media;
create trigger unit_media_after_delete
  after delete on rentals.unit_media
  for each row execute function rentals.unit_media_after_delete();

-- ---------------------------------------------------------------------------
-- Row Level Security: units, beds, unit_media
--   staff, admin : read all; add and edit (not status, not available_from)
--   caretaker    : read those of the properties they are assigned to
--   others       : nothing here (what a visitor reads is decided in 0010)
--   delete       : unit_media by staff and admin; units and beds in 0009
-- ---------------------------------------------------------------------------

alter table rentals.units enable row level security;

revoke all on rentals.units from public, anon, authenticated;
grant select on rentals.units to authenticated;
grant insert (
  property_id, code, name, type, rent_mode, floor_area_sqm, capacity, description, inclusions,
  monthly_rent_centavos, deposit_months, advance_months, holding_fee_centavos, bookable_online
) on rentals.units to authenticated;
grant update (
  code, name, type, rent_mode, floor_area_sqm, capacity, description, inclusions,
  monthly_rent_centavos, deposit_months, advance_months, holding_fee_centavos, bookable_online, published
) on rentals.units to authenticated;
grant select, insert, update, delete on rentals.units to app_rentals;

drop policy if exists units_select_office on rentals.units;
create policy units_select_office on rentals.units
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists units_select_caretaker on rentals.units;
create policy units_select_caretaker on rentals.units
  for select to authenticated
  using (rentals.is_assigned_to(property_id));

drop policy if exists units_insert_office on rentals.units;
create policy units_insert_office on rentals.units
  for insert to authenticated
  with check ((select rentals.is_staff()));

drop policy if exists units_update_office on rentals.units;
create policy units_update_office on rentals.units
  for update to authenticated
  using ((select rentals.is_staff()))
  with check ((select rentals.is_staff()));

alter table rentals.beds enable row level security;

revoke all on rentals.beds from public, anon, authenticated;
grant select on rentals.beds to authenticated;
grant insert (
  unit_id, code, label, monthly_rent_centavos, deposit_months, advance_months, holding_fee_centavos, bookable_online
) on rentals.beds to authenticated;
grant update (
  code, label, monthly_rent_centavos, deposit_months, advance_months, holding_fee_centavos, bookable_online, published
) on rentals.beds to authenticated;
grant select, insert, update, delete on rentals.beds to app_rentals;

drop policy if exists beds_select_office on rentals.beds;
create policy beds_select_office on rentals.beds
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists beds_select_caretaker on rentals.beds;
create policy beds_select_caretaker on rentals.beds
  for select to authenticated
  using (rentals.is_assigned_to(rentals.unit_property(unit_id)));

drop policy if exists beds_insert_office on rentals.beds;
create policy beds_insert_office on rentals.beds
  for insert to authenticated
  with check ((select rentals.is_staff()));

drop policy if exists beds_update_office on rentals.beds;
create policy beds_update_office on rentals.beds
  for update to authenticated
  using ((select rentals.is_staff()))
  with check ((select rentals.is_staff()));

alter table rentals.unit_media enable row level security;

revoke all on rentals.unit_media from public, anon, authenticated;
grant select, delete on rentals.unit_media to authenticated;
grant insert (unit_id, bed_id, path, thumb_path, caption, sort_order, is_cover) on rentals.unit_media to authenticated;
grant update (caption, sort_order, is_cover) on rentals.unit_media to authenticated;
grant select, insert, update, delete on rentals.unit_media to app_rentals;

drop policy if exists unit_media_select_office on rentals.unit_media;
create policy unit_media_select_office on rentals.unit_media
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists unit_media_select_caretaker on rentals.unit_media;
create policy unit_media_select_caretaker on rentals.unit_media
  for select to authenticated
  using (
    rentals.is_assigned_to(
      case when unit_id is not null then rentals.unit_property(unit_id) else rentals.bed_property(bed_id) end
    )
  );

drop policy if exists unit_media_insert_office on rentals.unit_media;
create policy unit_media_insert_office on rentals.unit_media
  for insert to authenticated
  with check ((select rentals.is_staff()));

drop policy if exists unit_media_update_office on rentals.unit_media;
create policy unit_media_update_office on rentals.unit_media
  for update to authenticated
  using ((select rentals.is_staff()))
  with check ((select rentals.is_staff()));

drop policy if exists unit_media_delete_office on rentals.unit_media;
create policy unit_media_delete_office on rentals.unit_media
  for delete to authenticated
  using ((select rentals.is_staff()));
