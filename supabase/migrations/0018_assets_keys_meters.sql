-- Triple R Rentals · build step 14 · assets, keys and meters, and utility charges.
-- SPEC §5.2 (tables assets, key_log, meter_readings) and §5.4 rules 23 to 26.
--
--   rule 23  every key handed out, returned, lost or replaced is one key_log
--            row; a lease cannot be ended while a key issued under it is
--            still out, unless staff mark it lost
--   rule 24  a meter reading is never lower than the one before; staff turn a
--            reading into one `utility` charge on the active lease, once
--   rule 25  an asset's condition changes only through a checklist or a
--            ticket (the door is rentals.asset_set_condition(); the checklist
--            and the ticket arrive with build steps 15 and 16)
--   rule 26  a key marked lost is written to audit_log
--   rule 27  meter photos are in the private bucket
--
-- Who does what (SPEC §4):
--   office staff (staff, admin)  everything here
--   caretaker                    for assigned properties only: reads assets,
--                                keys and meters; records keys handed out,
--                                returned and replaced; records readings.
--                                Marking a key lost, starting a new meter,
--                                deleting a reading and making a charge are
--                                for office staff.
--   everyone else                nothing
--
-- Choices made where the spec is silent (listed in the build report):
--   * The first reading of a meter is its baseline and cannot be charged:
--     there is nothing before it to subtract. Office staff can start a new
--     baseline when a meter is replaced.
--   * A utility charge is due `utility_due_days` after it is made (7).
--   * The rates start at 0, which means "not set": no charge is made until
--     an admin enters a rate (SPEC §11, item 7).
--   * A unit rented by the bed has several leases, so a reading on it is not
--     turned into a charge here.
--   * A reading whose charge was voided can be charged again.
--
-- No earlier migration is edited: earlier functions are changed with
-- `create or replace`.

-- ---------------------------------------------------------------------------
-- Settings (SPEC §11, item 7). The same defaults are in lib/settings.
-- ---------------------------------------------------------------------------

insert into rentals.settings (key, value, is_public) values
  ('electric_rate_centavos', '0'::jsonb, false),  -- per kWh; 0 means not set
  ('water_rate_centavos',    '0'::jsonb, false),  -- per cubic metre; 0 means not set
  ('utility_due_days',       '7'::jsonb, false)   -- a utility charge is due this many days after it is made
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- The property of a unit or of a bed.
create or replace function rentals.place_property(p_unit_id uuid, p_bed_id uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_unit_id is not null then (select u.property_id from rentals.units u where u.id = p_unit_id)
    else (select u.property_id from rentals.beds b join rentals.units u on u.id = b.unit_id where b.id = p_bed_id)
  end
$$;

-- True when the caller is office staff, or a caretaker assigned to the property.
create or replace function rentals.can_work_on(p_property_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select rentals.is_staff()), false) or coalesce(rentals.is_assigned_to(p_property_id), false)
$$;

revoke all on function rentals.place_property(uuid, uuid) from public, anon;
revoke all on function rentals.can_work_on(uuid) from public, anon;
grant execute on function rentals.place_property(uuid, uuid) to authenticated, app_rentals;
grant execute on function rentals.can_work_on(uuid) to authenticated, app_rentals;

-- ---------------------------------------------------------------------------
-- assets
-- ---------------------------------------------------------------------------

create table if not exists rentals.assets (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid references rentals.units (id) on delete cascade,
  bed_id uuid references rentals.beds (id) on delete cascade,
  name text not null constraint assets_name_check check (char_length(btrim(name)) between 1 and 200),
  category text not null default '' constraint assets_category_length check (char_length(category) <= 100),
  serial text not null default '' constraint assets_serial_length check (char_length(serial) <= 100),
  condition text not null default 'good'
    constraint assets_condition_check check (condition in ('good', 'fair', 'damaged', 'missing')),
  purchase_date date,
  purchase_cost_centavos bigint constraint assets_cost_check check (purchase_cost_centavos >= 0),
  notes text not null default '' constraint assets_notes_length check (char_length(notes) <= 1000),
  -- False for an asset that was taken away or thrown out; its history stays.
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid,
  constraint assets_one_parent check (num_nonnulls(unit_id, bed_id) = 1)
);

create index if not exists assets_unit_idx on rentals.assets (unit_id);
create index if not exists assets_bed_idx on rentals.assets (bed_id);

drop trigger if exists assets_stamp on rentals.assets;
create trigger assets_stamp
  before insert on rentals.assets
  for each row execute function rentals.stamp_insert();

drop trigger if exists assets_touch on rentals.assets;
create trigger assets_touch
  before update on rentals.assets
  for each row execute function rentals.touch_actor();

-- Rule 25: why an asset's condition is what it is. Append-only. No foreign
-- key on purpose (as status_log): the history outlives a deleted asset.
create table if not exists rentals.asset_condition_log (
  id uuid primary key default gen_random_uuid(),
  asset_id uuid not null,
  property_id uuid not null,
  old_condition text,
  new_condition text not null,
  source text not null
    constraint asset_condition_log_source_check check (source in ('created', 'inspection', 'ticket')),
  source_id uuid,
  note text not null default '' constraint asset_condition_log_note_length check (char_length(note) <= 500),
  actor_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()  -- by convention; never changes
);

create index if not exists asset_condition_log_asset_idx on rentals.asset_condition_log (asset_id, created_at desc);

drop trigger if exists asset_condition_log_append_only on rentals.asset_condition_log;
create trigger asset_condition_log_append_only
  before update or delete on rentals.asset_condition_log
  for each row execute function rentals.refuse_change();

drop trigger if exists asset_condition_log_no_truncate on rentals.asset_condition_log;
create trigger asset_condition_log_no_truncate
  before truncate on rentals.asset_condition_log
  for each statement execute function rentals.refuse_change();

-- An asset stays where it is, and its condition moves only inside a rule,
-- which marks the transaction first (rule 25).
create or replace function rentals.assets_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into rentals.asset_condition_log (asset_id, property_id, old_condition, new_condition, source, actor_id)
    values (new.id, rentals.place_property(new.unit_id, new.bed_id), null, new.condition, 'created', (select auth.uid()));
    return new;
  end if;
  if tg_op = 'DELETE' then
    perform rentals.audit_write(
      'asset.deleted', 'assets', old.id::text,
      jsonb_build_object('unit_id', old.unit_id, 'bed_id', old.bed_id, 'name', old.name, 'condition', old.condition), null
    );
    return old;
  end if;
  if new.unit_id is distinct from old.unit_id or new.bed_id is distinct from old.bed_id then
    raise exception 'An asset cannot be moved to another unit or bed. Mark it as no longer here and add it where it went.'
      using errcode = 'P0001';
  end if;
  if new.condition <> old.condition and coalesce(current_setting('rentals.asset_rule', true), '') <> 'on' then
    raise exception 'An asset''s condition changes only through a checklist or a maintenance ticket, so its history shows why.'
      using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.assets_guard() from public, anon, authenticated;

drop trigger if exists assets_guard on rentals.assets;
create trigger assets_guard
  before update on rentals.assets
  for each row execute function rentals.assets_guard();

drop trigger if exists assets_after_insert on rentals.assets;
create trigger assets_after_insert
  after insert on rentals.assets
  for each row execute function rentals.assets_guard();

drop trigger if exists assets_after_delete on rentals.assets;
create trigger assets_after_delete
  after delete on rentals.assets
  for each row execute function rentals.assets_guard();

-- Rule 25: the one door for a change of condition. Internal: called by the
-- checklist and ticket rules (build steps 15 and 16). Returns true when the
-- condition changed.
create or replace function rentals.asset_set_condition(
  p_asset_id uuid,
  p_condition text,
  p_source text,
  p_source_id uuid,
  p_note text default ''
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_asset rentals.assets%rowtype;
  v_previous text := coalesce(current_setting('rentals.asset_rule', true), '');
begin
  if p_source is null or p_source not in ('inspection', 'ticket') or p_source_id is null then
    raise exception 'An asset''s condition changes only through a checklist or a maintenance ticket.' using errcode = '22023';
  end if;
  select * into v_asset from rentals.assets a where a.id = p_asset_id for update;
  if not found or p_condition is null or v_asset.condition = p_condition then
    return false;
  end if;
  perform set_config('rentals.asset_rule', 'on', true);
  update rentals.assets a set condition = p_condition where a.id = p_asset_id;
  perform set_config('rentals.asset_rule', v_previous, true);
  insert into rentals.asset_condition_log (asset_id, property_id, old_condition, new_condition, source, source_id, note, actor_id)
  values (
    p_asset_id, rentals.place_property(v_asset.unit_id, v_asset.bed_id), v_asset.condition, p_condition,
    p_source, p_source_id, left(coalesce(p_note, ''), 500), (select auth.uid())
  );
  return true;
end
$$;

revoke all on function rentals.asset_set_condition(uuid, text, text, uuid, text) from public, anon, authenticated;

alter table rentals.assets enable row level security;
revoke all on rentals.assets from public, anon, authenticated;
grant select, delete on rentals.assets to authenticated;
grant insert (unit_id, bed_id, name, category, serial, condition, purchase_date, purchase_cost_centavos, notes)
  on rentals.assets to authenticated;
grant update (name, category, serial, purchase_date, purchase_cost_centavos, notes, active)
  on rentals.assets to authenticated;
grant select, insert, update, delete on rentals.assets to app_rentals;

drop policy if exists assets_select_office on rentals.assets;
create policy assets_select_office on rentals.assets
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists assets_select_caretaker on rentals.assets;
create policy assets_select_caretaker on rentals.assets
  for select to authenticated
  using (rentals.is_assigned_to(rentals.place_property(unit_id, bed_id)));

drop policy if exists assets_insert_office on rentals.assets;
create policy assets_insert_office on rentals.assets
  for insert to authenticated
  with check ((select rentals.is_staff()));

drop policy if exists assets_update_office on rentals.assets;
create policy assets_update_office on rentals.assets
  for update to authenticated
  using ((select rentals.is_staff()))
  with check ((select rentals.is_staff()));

drop policy if exists assets_delete_office on rentals.assets;
create policy assets_delete_office on rentals.assets
  for delete to authenticated
  using ((select rentals.is_staff()));

alter table rentals.asset_condition_log enable row level security;
revoke all on rentals.asset_condition_log from public, anon, authenticated;
grant select on rentals.asset_condition_log to authenticated;
grant select, insert on rentals.asset_condition_log to app_rentals;

drop policy if exists asset_condition_log_select_office on rentals.asset_condition_log;
create policy asset_condition_log_select_office on rentals.asset_condition_log
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists asset_condition_log_select_caretaker on rentals.asset_condition_log;
create policy asset_condition_log_select_caretaker on rentals.asset_condition_log
  for select to authenticated
  using (rentals.is_assigned_to(property_id));

-- ---------------------------------------------------------------------------
-- key_log (rule 23). Append-only: one row per key handed out, returned,
-- lost or replaced. `seq` orders rows written in the same transaction.
-- ---------------------------------------------------------------------------

create table if not exists rentals.key_log (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  unit_id uuid references rentals.units (id) on delete restrict,
  bed_id uuid references rentals.beds (id) on delete restrict,
  property_id uuid not null,
  key_label text not null constraint key_log_label_check check (char_length(btrim(key_label)) between 1 and 100),
  action text not null constraint key_log_action_check check (action in ('issued', 'returned', 'lost', 'replaced')),
  to_whom text not null default '' constraint key_log_to_whom_length check (char_length(to_whom) <= 200),
  -- The lease the key was issued under, when it went to the tenant.
  lease_id uuid references rentals.leases (id) on delete restrict,
  note text not null default '' constraint key_log_note_length check (char_length(note) <= 500),
  actor_id uuid,
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),  -- by convention; never changes
  constraint key_log_one_target check (num_nonnulls(unit_id, bed_id) = 1)
);

create index if not exists key_log_unit_idx on rentals.key_log (unit_id, seq desc);
create index if not exists key_log_bed_idx on rentals.key_log (bed_id, seq desc);
create index if not exists key_log_lease_idx on rentals.key_log (lease_id);

drop trigger if exists key_log_append_only on rentals.key_log;
create trigger key_log_append_only
  before update or delete on rentals.key_log
  for each row execute function rentals.refuse_change();

drop trigger if exists key_log_no_truncate on rentals.key_log;
create trigger key_log_no_truncate
  before truncate on rentals.key_log
  for each statement execute function rentals.refuse_change();

-- Records one thing that happened to one key.
--   issued    the key must not be out, and not lost without a replacement
--   returned  the key must be out
--   lost      office staff only; written to audit_log (rule 26)
--   replaced  only after `lost`
-- With p_to_tenant, the key is issued under the active lease on the place.
create or replace function rentals.record_key(
  p_unit_id uuid,
  p_bed_id uuid,
  p_label text,
  p_action text,
  p_to_whom text default '',
  p_to_tenant boolean default false,
  p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_label text := btrim(coalesce(p_label, ''));
  v_to_whom text := btrim(coalesce(p_to_whom, ''));
  v_note text := btrim(coalesce(p_note, ''));
  v_property uuid;
  v_last record;
  v_has_last boolean;
  v_lease uuid;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if num_nonnulls(p_unit_id, p_bed_id) <> 1 then
    raise exception 'Choose one unit or one bed.' using errcode = '22023';
  end if;
  v_property := rentals.place_property(p_unit_id, p_bed_id);
  if v_property is null or not rentals.can_work_on(v_property) then
    raise exception 'That unit or bed could not be found.' using errcode = 'P0002';
  end if;
  if p_action is null or p_action not in ('issued', 'returned', 'lost', 'replaced') then
    raise exception 'Choose what happened to the key.' using errcode = '22023';
  end if;
  if char_length(v_label) < 1 or char_length(v_label) > 100 then
    raise exception 'Say which key, for example "Front door 1".' using errcode = 'P0001';
  end if;
  if char_length(v_to_whom) > 200 or char_length(v_note) > 500 then
    raise exception 'The name or the note is too long.' using errcode = 'P0001';
  end if;
  if p_action = 'lost' and not (select rentals.is_staff()) then
    raise exception 'Only office staff can mark a key lost.' using errcode = '42501';
  end if;

  -- Two people recording the same key wait for each other.
  perform rentals.status_locked(p_unit_id, p_bed_id);
  select k.action, k.lease_id, k.to_whom into v_last
  from rentals.key_log k
  where k.unit_id is not distinct from p_unit_id and k.bed_id is not distinct from p_bed_id
    and lower(btrim(k.key_label)) = lower(v_label)
  order by k.seq desc
  limit 1;
  v_has_last := found;

  if p_action = 'issued' then
    if v_has_last and v_last.action = 'issued' then
      raise exception 'This key is already out. Record its return first.' using errcode = 'P0001';
    end if;
    if v_has_last and v_last.action = 'lost' then
      raise exception 'This key was marked lost. Record its replacement first.' using errcode = 'P0001';
    end if;
    if coalesce(p_to_tenant, false) then
      select l.id into v_lease from rentals.leases l
      where l.status = 'active' and l.unit_id is not distinct from p_unit_id and l.bed_id is not distinct from p_bed_id;
      if v_lease is null then
        raise exception 'There is no active lease on this place, so the key cannot be issued to its tenant.' using errcode = 'P0001';
      end if;
      if v_to_whom = '' then
        v_to_whom := 'The tenant';
      end if;
    elsif v_to_whom = '' then
      raise exception 'Say who the key is given to.' using errcode = 'P0001';
    end if;
  elsif p_action = 'returned' then
    if not v_has_last or v_last.action <> 'issued' then
      raise exception 'This key is not out, so there is nothing to return.' using errcode = 'P0001';
    end if;
    v_lease := v_last.lease_id;
    if v_to_whom = '' then
      v_to_whom := v_last.to_whom;
    end if;
  elsif p_action = 'lost' then
    if v_has_last and v_last.action = 'lost' then
      raise exception 'This key is already marked lost.' using errcode = 'P0001';
    end if;
    if v_has_last and v_last.action = 'issued' then
      v_lease := v_last.lease_id;
      if v_to_whom = '' then
        v_to_whom := v_last.to_whom;
      end if;
    end if;
  else
    if not v_has_last or v_last.action <> 'lost' then
      raise exception 'Only a key marked lost is replaced.' using errcode = 'P0001';
    end if;
  end if;

  insert into rentals.key_log (unit_id, bed_id, property_id, key_label, action, to_whom, lease_id, note, actor_id)
  values (p_unit_id, p_bed_id, v_property, v_label, p_action, v_to_whom, v_lease, v_note, v_uid)
  returning id into v_id;

  if p_action = 'lost' then
    perform rentals.audit_write(
      'key.lost', 'key_log', v_id::text, null,
      jsonb_build_object('unit_id', p_unit_id, 'bed_id', p_bed_id, 'key_label', v_label, 'lease_id', v_lease), v_note
    );
  end if;
  return v_id;
end
$$;

revoke all on function rentals.record_key(uuid, uuid, text, text, text, boolean, text) from public, anon;
grant execute on function rentals.record_key(uuid, uuid, text, text, text, boolean, text) to authenticated;

-- Rule 23: the keys issued under a lease that are still out. A key is out
-- while the latest thing recorded for it is `issued`.
create or replace function rentals.lease_keys_out(p_lease_id uuid)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(k.key_label order by k.seq), '{}')
  from rentals.key_log k
  where k.lease_id = p_lease_id and k.action = 'issued'
    and not exists (
      select 1 from rentals.key_log later
      where later.unit_id is not distinct from k.unit_id and later.bed_id is not distinct from k.bed_id
        and lower(btrim(later.key_label)) = lower(btrim(k.key_label)) and later.seq > k.seq
    )
$$;

revoke all on function rentals.lease_keys_out(uuid) from public, anon, authenticated;

alter table rentals.key_log enable row level security;
revoke all on rentals.key_log from public, anon, authenticated;
grant select on rentals.key_log to authenticated;
grant select, insert on rentals.key_log to app_rentals;

drop policy if exists key_log_select_office on rentals.key_log;
create policy key_log_select_office on rentals.key_log
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists key_log_select_caretaker on rentals.key_log;
create policy key_log_select_caretaker on rentals.key_log
  for select to authenticated
  using (rentals.is_assigned_to(property_id));

-- ---------------------------------------------------------------------------
-- Rule 23 on ending a lease. Replaces the function of 0013; the only change
-- is the check for keys still out. (The move-out checklist of rule 19 is
-- build step 15.)
-- ---------------------------------------------------------------------------

create or replace function rentals.end_lease(p_lease_id uuid, p_reason text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease rentals.leases%rowtype;
  v_today date := rentals.manila_today();
  v_reason text := btrim(coalesce(p_reason, ''));
  v_charge uuid;
  v_keys text[];
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can end a lease.' using errcode = '42501';
  end if;
  if char_length(v_reason) > 1000 then
    raise exception 'Keep the note to 1,000 characters or fewer.' using errcode = 'P0001';
  end if;
  select * into v_lease from rentals.leases l where l.id = p_lease_id for update;
  if not found then
    raise exception 'That lease could not be found.' using errcode = 'P0002';
  end if;
  if v_lease.status <> 'active' then
    raise exception 'Only an active lease can be ended.' using errcode = 'P0001';
  end if;
  if v_lease.end_date is null or v_lease.end_date > v_today then
    raise exception 'This lease has not reached its last day. To end it sooner, record notice with the earlier last day first.'
      using errcode = 'P0001';
  end if;
  -- Step 14, rule 23.
  v_keys := rentals.lease_keys_out(p_lease_id);
  if cardinality(v_keys) > 0 then
    raise exception 'A key issued under this lease is still out (%). Record its return, or have office staff mark it lost, before ending the lease.',
      array_to_string(v_keys, ', ')
      using errcode = 'P0001';
  end if;

  for v_charge in
    select c.id from rentals.charges c
    where c.lease_id = p_lease_id and c.status = 'unpaid' and coalesce(c.period_start, c.due_date) > v_today
  loop
    perform rentals.charge_void(v_charge, 'The lease ended');
  end loop;

  update rentals.leases l set status = 'ended', end_reason = v_reason, ended_at = now(), ended_by = (select auth.uid())
  where l.id = p_lease_id;
  perform rentals.audit_write(
    'lease.ended', 'leases', p_lease_id::text, null, jsonb_build_object('end_date', v_lease.end_date, 'reason', v_reason)
  );
end
$$;

revoke all on function rentals.end_lease(uuid, text) from public, anon;
grant execute on function rentals.end_lease(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- meter_readings (rule 24)
-- ---------------------------------------------------------------------------

create table if not exists rentals.meter_readings (
  id uuid primary key default gen_random_uuid(),
  seq bigint generated always as identity,
  unit_id uuid not null references rentals.units (id) on delete restrict,
  property_id uuid not null,
  meter_type text not null constraint meter_readings_type_check check (meter_type in ('electric', 'water')),
  reading numeric(12, 2) not null constraint meter_readings_reading_check check (reading >= 0),
  read_date date not null,
  -- Object name in the private bucket, under the folder of the person who took it.
  photo_path text
    constraint meter_readings_photo_path_check
    check (photo_path ~ '^[0-9a-f-]{36}/meters/[0-9a-f-]{36}\.(jpg|png|webp)$'),
  -- The first reading of a meter, or of a new meter: nothing before it.
  is_baseline boolean not null default false,
  previous_reading numeric(12, 2),
  previous_read_date date,
  -- Set when the reading is turned into a charge.
  rate_centavos bigint,
  charge_id uuid references rentals.charges (id) on delete restrict,
  charged_at timestamptz,
  charged_by uuid,
  note text not null default '' constraint meter_readings_note_length check (char_length(note) <= 500),
  recorded_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Rule 24: never lower than the one before.
  constraint meter_readings_not_lower check (
    (is_baseline and previous_reading is null and previous_read_date is null)
    or (not is_baseline and previous_reading is not null and previous_read_date is not null
        and reading >= previous_reading and read_date >= previous_read_date)
  )
);

create index if not exists meter_readings_unit_idx on rentals.meter_readings (unit_id, meter_type, read_date desc, seq desc);

drop trigger if exists meter_readings_touch on rentals.meter_readings;
create trigger meter_readings_touch
  before update on rentals.meter_readings
  for each row execute function rentals.touch();

-- A reading is not edited. Only a rule changes or removes a row, and it
-- marks the transaction first.
create or replace function rentals.meter_readings_guard()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if coalesce(current_setting('rentals.meter_rule', true), '') <> 'on' then
    raise exception 'A meter reading is not edited. Delete the latest reading and enter it again.' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  if new.unit_id <> old.unit_id or new.meter_type <> old.meter_type or new.reading <> old.reading
     or new.read_date <> old.read_date or new.is_baseline <> old.is_baseline
     or new.previous_reading is distinct from old.previous_reading then
    raise exception 'A meter reading is not edited. Delete the latest reading and enter it again.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.meter_readings_guard() from public, anon, authenticated;

drop trigger if exists meter_readings_guard on rentals.meter_readings;
create trigger meter_readings_guard
  before update or delete on rentals.meter_readings
  for each row execute function rentals.meter_readings_guard();

-- Office staff, or a caretaker of the property, record a reading.
create or replace function rentals.record_meter_reading(
  p_unit_id uuid,
  p_meter_type text,
  p_reading numeric,
  p_read_date date default null,
  p_photo_path text default null,
  p_new_meter boolean default false,
  p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_today date := rentals.manila_today();
  v_date date := coalesce(p_read_date, rentals.manila_today());
  v_note text := btrim(coalesce(p_note, ''));
  v_property uuid;
  v_last record;
  v_has_last boolean;
  v_baseline boolean;
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select u.property_id into v_property from rentals.units u where u.id = p_unit_id for update;
  if v_property is null or not rentals.can_work_on(v_property) then
    raise exception 'That unit could not be found.' using errcode = 'P0002';
  end if;
  if p_meter_type is null or p_meter_type not in ('electric', 'water') then
    raise exception 'Choose the electricity meter or the water meter.' using errcode = '22023';
  end if;
  if p_reading is null or p_reading < 0 or p_reading > 9999999999 then
    raise exception 'Enter the number shown on the meter.' using errcode = 'P0001';
  end if;
  if v_date > v_today then
    raise exception 'The date of the reading cannot be in the future.' using errcode = 'P0001';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'Keep the note to 500 characters or fewer.' using errcode = 'P0001';
  end if;
  if p_photo_path is not null
     and (p_photo_path !~ '^[0-9a-f-]{36}/meters/[0-9a-f-]{36}\.(jpg|png|webp)$' or left(p_photo_path, 36) <> v_uid::text) then
    raise exception 'The photo could not be attached. Upload it again.' using errcode = 'P0001';
  end if;

  select m.reading, m.read_date into v_last
  from rentals.meter_readings m
  where m.unit_id = p_unit_id and m.meter_type = p_meter_type
  order by m.read_date desc, m.seq desc
  limit 1;
  v_has_last := found;
  v_baseline := not v_has_last;

  if v_has_last then
    if v_date < v_last.read_date then
      raise exception 'The last reading of this meter was on %. Enter a date on or after it.', to_char(v_last.read_date, 'FMMonth FMDD, YYYY')
        using errcode = 'P0001';
    end if;
    if coalesce(p_new_meter, false) then
      if not (select rentals.is_staff()) then
        raise exception 'Only office staff can start a new meter.' using errcode = '42501';
      end if;
      if char_length(v_note) < 3 then
        raise exception 'Say in the note why the meter starts again, for example that it was replaced.' using errcode = 'P0001';
      end if;
      v_baseline := true;
    elsif round(p_reading, 2) < v_last.reading then
      -- Rule 24
      raise exception 'A reading cannot be lower than the one before it (%). Check the meter and enter it again.',
        trim(to_char(v_last.reading, 'FM999,999,999,990.00'))
        using errcode = 'P0001';
    end if;
  end if;

  insert into rentals.meter_readings (
    unit_id, property_id, meter_type, reading, read_date, photo_path, is_baseline,
    previous_reading, previous_read_date, note, recorded_by
  )
  values (
    p_unit_id, v_property, p_meter_type, round(p_reading, 2), v_date, p_photo_path, v_baseline,
    case when v_baseline then null else v_last.reading end,
    case when v_baseline then null else v_last.read_date end,
    v_note, v_uid
  )
  returning id into v_id;

  if v_baseline and v_has_last then
    perform rentals.audit_write(
      'meter.new_baseline', 'meter_readings', v_id::text,
      jsonb_build_object('reading', v_last.reading), jsonb_build_object('reading', round(p_reading, 2), 'meter_type', p_meter_type), v_note
    );
  end if;
  return v_id;
end
$$;

revoke all on function rentals.record_meter_reading(uuid, text, numeric, date, text, boolean, text) from public, anon;
grant execute on function rentals.record_meter_reading(uuid, text, numeric, date, text, boolean, text) to authenticated;

-- Office staff remove a reading typed wrongly: only the latest of its meter,
-- and only while it has no charge that still stands.
create or replace function rentals.delete_meter_reading(p_reading_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.meter_readings%rowtype;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can delete a meter reading.' using errcode = '42501';
  end if;
  select * into v_row from rentals.meter_readings m where m.id = p_reading_id for update;
  if not found then
    raise exception 'That reading could not be found.' using errcode = 'P0002';
  end if;
  if v_row.charge_id is not null then
    raise exception 'This reading was turned into a charge, so it stays on record.' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from rentals.meter_readings m
    where m.unit_id = v_row.unit_id and m.meter_type = v_row.meter_type and m.seq > v_row.seq
  ) then
    raise exception 'Only the latest reading of a meter can be deleted.' using errcode = 'P0001';
  end if;
  perform set_config('rentals.meter_rule', 'on', true);
  delete from rentals.meter_readings m where m.id = p_reading_id;
  perform set_config('rentals.meter_rule', '', true);
  perform rentals.audit_write(
    'meter_reading.deleted', 'meter_readings', p_reading_id::text,
    jsonb_build_object('unit_id', v_row.unit_id, 'meter_type', v_row.meter_type, 'reading', v_row.reading, 'read_date', v_row.read_date),
    null
  );
end
$$;

revoke all on function rentals.delete_meter_reading(uuid) from public, anon;
grant execute on function rentals.delete_meter_reading(uuid) to authenticated;

-- Rule 24: one `utility` charge for one reading, on the active lease of the
-- unit: (reading − previous reading) × the rate in settings, rounded to the
-- centavo. The unique index is what keeps it to one.
create unique index if not exists charges_one_per_meter_reading on rentals.charges (source_id)
  where type = 'utility' and source_table = 'meter_readings' and status <> 'void';

create or replace function rentals.charge_meter_reading(p_reading_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.meter_readings%rowtype;
  v_today date := rentals.manila_today();
  v_used numeric;
  v_rate bigint;
  v_amount bigint;
  v_lease uuid;
  v_due_days integer := greatest(0, rentals.setting_number('utility_due_days', 7))::integer;
  v_charge uuid;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can turn a reading into a charge.' using errcode = '42501';
  end if;
  select * into v_row from rentals.meter_readings m where m.id = p_reading_id for update;
  if not found then
    raise exception 'That reading could not be found.' using errcode = 'P0002';
  end if;
  if v_row.is_baseline then
    raise exception 'This is the first reading of the meter, so there is nothing before it to charge from.' using errcode = 'P0001';
  end if;
  if v_row.charge_id is not null
     and exists (select 1 from rentals.charges c where c.id = v_row.charge_id and c.status <> 'void') then
    raise exception 'This reading was already charged. A reading is charged once.' using errcode = 'P0001';
  end if;
  v_used := v_row.reading - v_row.previous_reading;
  if v_used <= 0 then
    raise exception 'Nothing was used between the two readings, so there is nothing to charge.' using errcode = 'P0001';
  end if;
  v_rate := greatest(0, rentals.setting_number(
    case v_row.meter_type when 'electric' then 'electric_rate_centavos' else 'water_rate_centavos' end, 0))::bigint;
  if v_rate <= 0 then
    raise exception 'The % rate is not set. An admin enters it under Settings, Utilities.',
      case v_row.meter_type when 'electric' then 'electricity' else 'water' end
      using errcode = 'P0001';
  end if;
  if exists (select 1 from rentals.units u where u.id = v_row.unit_id and u.rent_mode = 'by_bed') then
    raise exception 'This unit is rented by the bed, so there is no single lease to charge.' using errcode = 'P0001';
  end if;
  select l.id into v_lease from rentals.leases l where l.status = 'active' and l.unit_id = v_row.unit_id;
  if v_lease is null then
    raise exception 'There is no active lease on this unit to charge.' using errcode = 'P0001';
  end if;
  v_amount := round(v_used * v_rate)::bigint;
  if v_amount <= 0 then
    raise exception 'The amount comes to nothing, so no charge was made.' using errcode = 'P0001';
  end if;

  insert into rentals.charges (lease_id, type, period_start, period_end, amount_centavos, due_date, description, source_table, source_id)
  values (
    v_lease, 'utility', v_row.previous_read_date, v_row.read_date, v_amount, v_today + v_due_days,
    case v_row.meter_type when 'electric' then 'Electricity' else 'Water' end
      || ': ' || trim(to_char(v_used, 'FM999,999,999,990.00'))
      || case v_row.meter_type when 'electric' then ' kWh' else ' cu m' end
      || ' at ' || rentals.pesos(v_rate),
    'meter_readings', p_reading_id
  )
  returning id into v_charge;

  perform set_config('rentals.meter_rule', 'on', true);
  update rentals.meter_readings m
  set charge_id = v_charge, rate_centavos = v_rate, charged_at = now(), charged_by = (select auth.uid())
  where m.id = p_reading_id;
  perform set_config('rentals.meter_rule', '', true);
  return v_charge;
end
$$;

revoke all on function rentals.charge_meter_reading(uuid) from public, anon;
grant execute on function rentals.charge_meter_reading(uuid) to authenticated;

alter table rentals.meter_readings enable row level security;
revoke all on rentals.meter_readings from public, anon, authenticated;
grant select on rentals.meter_readings to authenticated;
grant select, insert, update, delete on rentals.meter_readings to app_rentals;

drop policy if exists meter_readings_select_office on rentals.meter_readings;
create policy meter_readings_select_office on rentals.meter_readings
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists meter_readings_select_caretaker on rentals.meter_readings;
create policy meter_readings_select_caretaker on rentals.meter_readings
  for select to authenticated
  using (rentals.is_assigned_to(property_id));

-- ---------------------------------------------------------------------------
-- Rule 27: who may open a private file that is linked from a record, beyond
-- its uploader and office staff (the policies of 0007). Here: a meter photo,
-- for a caretaker of the same property. Build steps 15 and 16 add checklist
-- and ticket photos.
--
-- This function gives nobody anything by itself. It is used by one extra
-- policy on storage.objects, which the project owner adds from
-- supabase/owner-sql/private_file_links.sql, because a migration here does
-- not touch the storage schema. Without that policy a photo is opened by
-- the person who took it and by office staff only.
-- ---------------------------------------------------------------------------

create or replace function rentals.private_file_readable(p_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from rentals.meter_readings m
    where m.photo_path = p_name and rentals.is_assigned_to(m.property_id)
  )
$$;

revoke all on function rentals.private_file_readable(text) from public, anon;
grant execute on function rentals.private_file_readable(text) to authenticated, app_rentals;
