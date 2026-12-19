-- Triple R Rentals · build step 16 · maintenance tickets, blocking tickets,
-- costs. SPEC §5.2 (rule 10, rule 12), §5.3 (rule 19), §5.4 (rule 25), §6.
--
--   rule 10  a blocking ticket on a vacant unit or bed sets it to
--            `maintenance`; when the last blocking ticket on it closes it
--            returns to `available`; a blocking ticket on an occupied place
--            changes nothing
--   rule 12  a unit or bed with a ticket in its history cannot be deleted
--            (the foreign keys below refuse)
--   rule 19  a lease that ends while a blocking ticket is open leaves the
--            place in `maintenance`, not `available`
--   rule 25  a ticket is the other way an asset's condition changes
--   rule 27  ticket photos are in the private bucket
--
-- Who does what (SPEC §4):
--   tenant      opens a ticket for the place of their own active lease,
--               reads their own tickets (without the cost), cancels one that
--               nobody has started
--   caretaker   for assigned properties: opens, starts, resolves and cancels
--               tickets, sets the blocking flag
--   office staff  all of that, everywhere, and the cost
--
-- Choices made where the spec is silent (listed in the build report):
--   * "Vacant" is `available`. A place that is draft, inactive, reserved,
--     occupied or on notice keeps its status when a ticket is marked
--     blocking; a held place that is released while the ticket is still open
--     goes to `maintenance` instead of `available`, as rule 19 says for a
--     lease that ends.
--   * When the last blocking ticket closes, the place returns to `available`
--     only if a ticket is what put it in `maintenance`. A place staff set to
--     Maintenance by hand stays there until staff change it.
--   * A blocking ticket on a unit rented by the bed applies to each of its beds.
--   * A resolved or cancelled ticket is final. More work is a new ticket.
--   * The cost is entered by office staff only: a caretaker has no money screens.

create table if not exists rentals.maintenance_tickets (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity,
  property_id uuid not null,
  unit_id uuid references rentals.units (id) on delete restrict,
  bed_id uuid references rentals.beds (id) on delete restrict,
  asset_id uuid references rentals.assets (id) on delete restrict,
  -- The lease of the tenant who reported it, when a tenant did.
  lease_id uuid references rentals.leases (id) on delete restrict,
  reported_by uuid,
  title text not null constraint maintenance_tickets_title_check check (char_length(btrim(title)) between 3 and 200),
  description text not null default '' constraint maintenance_tickets_description_length check (char_length(description) <= 2000),
  status text not null default 'open'
    constraint maintenance_tickets_status_check check (status in ('open', 'in_progress', 'resolved', 'cancelled')),
  is_blocking boolean not null default false,
  cost_centavos bigint constraint maintenance_tickets_cost_check check (cost_centavos >= 0),
  resolution_note text not null default '' constraint maintenance_tickets_resolution_length check (char_length(resolution_note) <= 2000),
  -- Object names in the private bucket, each under the folder of the person who took it.
  photos text[] not null default '{}'
    constraint maintenance_tickets_photos_check check (
      cardinality(photos) <= 10
      and array_to_string(photos, ' ') ~ '^([0-9a-f-]{36}/tickets/[0-9a-f-]{36}\.(jpg|png|webp)( |$))*$'
    ),
  started_at timestamptz,
  started_by uuid,
  closed_at timestamptz,
  closed_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint maintenance_tickets_one_place check (num_nonnulls(unit_id, bed_id) = 1),
  constraint maintenance_tickets_closed_check check ((status in ('resolved', 'cancelled')) = (closed_at is not null))
);

create index if not exists maintenance_tickets_property_idx on rentals.maintenance_tickets (property_id, status);
create index if not exists maintenance_tickets_unit_idx on rentals.maintenance_tickets (unit_id);
create index if not exists maintenance_tickets_bed_idx on rentals.maintenance_tickets (bed_id);
create index if not exists maintenance_tickets_reporter_idx on rentals.maintenance_tickets (reported_by);
create index if not exists maintenance_tickets_asset_idx on rentals.maintenance_tickets (asset_id);

drop trigger if exists maintenance_tickets_touch on rentals.maintenance_tickets;
create trigger maintenance_tickets_touch
  before update on rentals.maintenance_tickets
  for each row execute function rentals.touch();

-- A ticket changes only inside a rule; a closed ticket keeps everything but its cost.
create or replace function rentals.maintenance_tickets_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('rentals.ticket_rule', true), '') <> 'on' then
    raise exception 'A ticket is changed only on its own screen.' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' then
    raise exception 'A ticket is not deleted. Cancel it instead.' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' then
    if new.unit_id is distinct from old.unit_id or new.bed_id is distinct from old.bed_id
       or new.property_id <> old.property_id or new.reported_by is distinct from old.reported_by
       or new.lease_id is distinct from old.lease_id then
      raise exception 'A ticket stays with its place and with who reported it.' using errcode = 'P0001';
    end if;
    if old.status in ('resolved', 'cancelled') and (
      new.status <> old.status or new.is_blocking <> old.is_blocking or new.title <> old.title
      or new.description <> old.description or new.resolution_note <> old.resolution_note
      or new.photos <> old.photos or new.closed_at is distinct from old.closed_at
    ) then
      raise exception 'This ticket is closed. Open a new ticket for more work.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end
$$;

revoke all on function rentals.maintenance_tickets_guard() from public, anon, authenticated;

drop trigger if exists maintenance_tickets_guard on rentals.maintenance_tickets;
create trigger maintenance_tickets_guard
  before insert or update or delete on rentals.maintenance_tickets
  for each row execute function rentals.maintenance_tickets_guard();

-- ---------------------------------------------------------------------------
-- Rule 10: blocking tickets and the status of a place.
-- ---------------------------------------------------------------------------

-- True while a blocking ticket is open on this unit or bed (for a bed: on
-- the bed, or on its unit as a whole).
create or replace function rentals.has_blocking_ticket(p_unit_id uuid, p_bed_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from rentals.maintenance_tickets t
    where t.is_blocking and t.status in ('open', 'in_progress')
      and (
        (p_unit_id is not null and t.unit_id = p_unit_id)
        or (p_bed_id is not null and (t.bed_id = p_bed_id or t.unit_id = (select b.unit_id from rentals.beds b where b.id = p_bed_id)))
      )
  )
$$;

revoke all on function rentals.has_blocking_ticket(uuid, uuid) from public, anon, authenticated;
grant execute on function rentals.has_blocking_ticket(uuid, uuid) to app_rentals;

-- Internal: brings one unit or bed in line with its blocking tickets.
create or replace function rentals.ticket_sync_one(p_unit_id uuid, p_bed_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text := rentals.status_locked(p_unit_id, p_bed_id);
  v_blocked boolean := rentals.has_blocking_ticket(p_unit_id, p_bed_id);
  v_source text;
begin
  if v_blocked and v_status = 'available' then
    perform rentals.status_apply(p_unit_id, p_bed_id, 'maintenance', 'ticket', 'A blocking ticket is open');
  elsif not v_blocked and v_status = 'maintenance' then
    -- Only when a ticket is what put it there: a status set by hand stays.
    select s.source into v_source from rentals.status_log s
    where s.unit_id is not distinct from p_unit_id and s.bed_id is not distinct from p_bed_id and s.new_status = 'maintenance'
    order by s.created_at desc
    limit 1;
    if v_source = 'ticket' then
      perform rentals.status_apply(p_unit_id, p_bed_id, 'available', 'ticket', 'The last blocking ticket closed');
    end if;
  end if;
end
$$;

revoke all on function rentals.ticket_sync_one(uuid, uuid) from public, anon, authenticated;

-- Internal: the same for the place of a ticket. A unit rented by the bed has
-- no status of its own (rule 6), so its beds are brought in line instead.
create or replace function rentals.ticket_sync_place(p_unit_id uuid, p_bed_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bed uuid;
begin
  if p_bed_id is not null then
    perform rentals.ticket_sync_one(null, p_bed_id);
  elsif exists (select 1 from rentals.units u where u.id = p_unit_id and u.rent_mode = 'by_bed') then
    for v_bed in select b.id from rentals.beds b where b.unit_id = p_unit_id order by b.id loop
      perform rentals.ticket_sync_one(null, v_bed);
    end loop;
  else
    perform rentals.ticket_sync_one(p_unit_id, null);
  end if;
end
$$;

revoke all on function rentals.ticket_sync_place(uuid, uuid) from public, anon, authenticated;

create or replace function rentals.maintenance_tickets_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.is_blocking and new.status in ('open', 'in_progress') then
      perform rentals.ticket_sync_place(new.unit_id, new.bed_id);
    end if;
  elsif (new.is_blocking and new.status in ('open', 'in_progress')) is distinct from (old.is_blocking and old.status in ('open', 'in_progress')) then
    perform rentals.ticket_sync_place(new.unit_id, new.bed_id);
  end if;
  return new;
end
$$;

revoke all on function rentals.maintenance_tickets_sync() from public, anon, authenticated;

drop trigger if exists maintenance_tickets_sync on rentals.maintenance_tickets;
create trigger maintenance_tickets_sync
  after insert or update of status, is_blocking on rentals.maintenance_tickets
  for each row execute function rentals.maintenance_tickets_sync();

-- Rule 19: a lease that stops being active frees the place, to `maintenance`
-- when a blocking ticket is open. (Replaces the function of 0009.)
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
      if rentals.has_blocking_ticket(new.unit_id, new.bed_id) then
        perform rentals.status_apply(new.unit_id, new.bed_id, 'maintenance', 'ticket', 'Lease ' || new.status || '; a blocking ticket is open');
      else
        perform rentals.status_apply(new.unit_id, new.bed_id, 'available', 'lease', 'Lease ' || new.status);
      end if;
    end if;
  end if;
  return new;
end
$$;

revoke all on function rentals.leases_sync_status() from public, anon, authenticated;

-- The same for a hold that is released. (Replaces the function of 0009.)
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
      if rentals.has_blocking_ticket(new.unit_id, new.bed_id) then
        perform rentals.status_apply(new.unit_id, new.bed_id, 'maintenance', 'ticket', 'Reservation ' || new.status || '; a blocking ticket is open');
      else
        perform rentals.status_apply(new.unit_id, new.bed_id, 'available', 'reservation', 'Reservation ' || new.status);
      end if;
    end if;
  end if;
  return new;
end
$$;

revoke all on function rentals.reservations_sync_status() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Working on tickets
-- ---------------------------------------------------------------------------

-- Internal: checks a list of photos for a caller; `p_have` are already on the ticket.
create or replace function rentals.ticket_photos_check(p_photos text[], p_have text[])
returns text[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_photos text[] := coalesce(p_photos, '{}');
  v_photo text;
begin
  if cardinality(v_photos) > 10 then
    raise exception 'A ticket holds up to 10 photos.' using errcode = 'P0001';
  end if;
  foreach v_photo in array v_photos loop
    if v_photo is null or v_photo !~ '^[0-9a-f-]{36}/tickets/[0-9a-f-]{36}\.(jpg|png|webp)$'
       or (not (v_photo = any (coalesce(p_have, '{}'))) and left(v_photo, 36) <> v_uid::text) then
      raise exception 'A photo could not be attached. Upload it again.' using errcode = 'P0001';
    end if;
  end loop;
  return v_photos;
end
$$;

revoke all on function rentals.ticket_photos_check(text[], text[]) from public, anon, authenticated;

-- Internal: title and description, trimmed and checked.
create or replace function rentals.ticket_text_check(p_title text, p_description text)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if char_length(btrim(coalesce(p_title, ''))) < 3 or char_length(btrim(coalesce(p_title, ''))) > 200 then
    raise exception 'Say in a few words what is wrong (3 to 200 characters).' using errcode = 'P0001';
  end if;
  if char_length(btrim(coalesce(p_description, ''))) > 2000 then
    raise exception 'Keep the details to 2,000 characters or fewer.' using errcode = 'P0001';
  end if;
end
$$;

revoke all on function rentals.ticket_text_check(text, text) from public, anon, authenticated;

-- A caretaker (assigned property) or office staff open a ticket on a unit or bed.
create or replace function rentals.open_ticket(
  p_unit_id uuid,
  p_bed_id uuid,
  p_title text,
  p_description text default '',
  p_blocking boolean default false,
  p_asset_id uuid default null,
  p_asset_condition text default null,
  p_photos text[] default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_property uuid;
  v_photos text[];
  v_id uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if num_nonnulls(p_unit_id, p_bed_id) <> 1 then
    raise exception 'Choose one unit or one bed.' using errcode = '22023';
  end if;
  v_property := rentals.place_property(p_unit_id, p_bed_id);
  if v_property is null or not rentals.can_work_on(v_property) then
    raise exception 'That unit or bed could not be found.' using errcode = 'P0002';
  end if;
  perform rentals.ticket_text_check(p_title, p_description);
  if p_asset_id is not null and not exists (
    select 1 from rentals.assets a
    where a.id = p_asset_id and a.unit_id is not distinct from p_unit_id and a.bed_id is not distinct from p_bed_id
  ) then
    raise exception 'That item does not belong to this unit or bed.' using errcode = 'P0001';
  end if;
  if p_asset_condition is not null and (p_asset_id is null or p_asset_condition not in ('good', 'fair', 'damaged', 'missing')) then
    raise exception 'Choose an item and one of Good, Fair, Damaged or Missing.' using errcode = '22023';
  end if;
  v_photos := rentals.ticket_photos_check(p_photos, '{}');

  perform set_config('rentals.ticket_rule', 'on', true);
  insert into rentals.maintenance_tickets (property_id, unit_id, bed_id, asset_id, reported_by, title, description, is_blocking, photos)
  values (v_property, p_unit_id, p_bed_id, p_asset_id, (select auth.uid()), btrim(p_title), btrim(coalesce(p_description, '')), coalesce(p_blocking, false), v_photos)
  returning id into v_id;
  perform set_config('rentals.ticket_rule', '', true);
  -- Rule 25
  if p_asset_condition is not null then
    perform rentals.asset_set_condition(p_asset_id, p_asset_condition, 'ticket', v_id, btrim(p_title));
  end if;
  return v_id;
end
$$;

revoke all on function rentals.open_ticket(uuid, uuid, text, text, boolean, uuid, text, text[]) from public, anon;
grant execute on function rentals.open_ticket(uuid, uuid, text, text, boolean, uuid, text, text[]) to authenticated;

-- A tenant opens a ticket for the place of their own active lease. Never
-- blocking: that is for the people who look at the place.
create or replace function rentals.open_my_ticket(p_lease_id uuid, p_title text, p_description text default '', p_photos text[] default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease rentals.leases%rowtype;
  v_photos text[];
  v_id uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into v_lease from rentals.leases l
  where l.id = p_lease_id and l.status = 'active' and l.tenant_id = (select rentals.my_tenant_id());
  if not found then
    raise exception 'A ticket is opened for the place of your active lease.' using errcode = 'P0002';
  end if;
  perform rentals.ticket_text_check(p_title, p_description);
  if (select count(*) from rentals.maintenance_tickets t
      where t.reported_by = (select auth.uid()) and t.status in ('open', 'in_progress')) >= 10 then
    raise exception 'You have 10 tickets open already. Wait for one to be closed, or call the office.' using errcode = 'P0001';
  end if;
  v_photos := rentals.ticket_photos_check(p_photos, '{}');
  perform set_config('rentals.ticket_rule', 'on', true);
  insert into rentals.maintenance_tickets (property_id, unit_id, bed_id, lease_id, reported_by, title, description, photos)
  values (rentals.place_property(v_lease.unit_id, v_lease.bed_id), v_lease.unit_id, v_lease.bed_id, p_lease_id, (select auth.uid()),
          btrim(p_title), btrim(coalesce(p_description, '')), v_photos)
  returning id into v_id;
  perform set_config('rentals.ticket_rule', '', true);
  return v_id;
end
$$;

revoke all on function rentals.open_my_ticket(uuid, text, text, text[]) from public, anon;
grant execute on function rentals.open_my_ticket(uuid, text, text, text[]) to authenticated;

-- Internal: the ticket, locked, for a caretaker of its property or office staff.
create or replace function rentals.ticket_for_work(p_ticket_id uuid, p_open_only boolean default true)
returns rentals.maintenance_tickets
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.maintenance_tickets%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into v_row from rentals.maintenance_tickets t where t.id = p_ticket_id for update;
  if not found or not rentals.can_work_on(v_row.property_id) then
    raise exception 'That ticket could not be found.' using errcode = 'P0002';
  end if;
  if p_open_only and v_row.status in ('resolved', 'cancelled') then
    raise exception 'This ticket is closed. Open a new ticket for more work.' using errcode = 'P0001';
  end if;
  return v_row;
end
$$;

revoke all on function rentals.ticket_for_work(uuid, boolean) from public, anon, authenticated;

create or replace function rentals.start_ticket(p_ticket_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.maintenance_tickets%rowtype := rentals.ticket_for_work(p_ticket_id);
begin
  if v_row.status <> 'open' then
    raise exception 'Work on this ticket has already started.' using errcode = 'P0001';
  end if;
  perform set_config('rentals.ticket_rule', 'on', true);
  update rentals.maintenance_tickets t set status = 'in_progress', started_at = now(), started_by = (select auth.uid())
  where t.id = p_ticket_id;
  perform set_config('rentals.ticket_rule', '', true);
end
$$;

revoke all on function rentals.start_ticket(uuid) from public, anon;
grant execute on function rentals.start_ticket(uuid) to authenticated;

-- Rule 10: the blocking flag. Written to the audit log, because it changes
-- whether the place can be rented.
create or replace function rentals.set_ticket_blocking(p_ticket_id uuid, p_blocking boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.maintenance_tickets%rowtype := rentals.ticket_for_work(p_ticket_id);
begin
  if p_blocking is null or v_row.is_blocking = p_blocking then
    return;
  end if;
  perform set_config('rentals.ticket_rule', 'on', true);
  update rentals.maintenance_tickets t set is_blocking = p_blocking where t.id = p_ticket_id;
  perform set_config('rentals.ticket_rule', '', true);
  perform rentals.audit_write(
    'ticket.blocking_set', 'maintenance_tickets', p_ticket_id::text,
    jsonb_build_object('is_blocking', v_row.is_blocking), jsonb_build_object('is_blocking', p_blocking)
  );
end
$$;

revoke all on function rentals.set_ticket_blocking(uuid, boolean) from public, anon;
grant execute on function rentals.set_ticket_blocking(uuid, boolean) to authenticated;

-- Adds photos to an open ticket.
create or replace function rentals.add_ticket_photos(p_ticket_id uuid, p_photos text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.maintenance_tickets%rowtype := rentals.ticket_for_work(p_ticket_id);
  v_all text[];
begin
  select array(select distinct x from unnest(v_row.photos || coalesce(p_photos, '{}')) as x order by x) into v_all;
  v_all := rentals.ticket_photos_check(v_all, v_row.photos);
  perform set_config('rentals.ticket_rule', 'on', true);
  update rentals.maintenance_tickets t set photos = v_row.photos || array(select x from unnest(v_all) as x where not (x = any (v_row.photos)))
  where t.id = p_ticket_id;
  perform set_config('rentals.ticket_rule', '', true);
end
$$;

revoke all on function rentals.add_ticket_photos(uuid, text[]) from public, anon;
grant execute on function rentals.add_ticket_photos(uuid, text[]) to authenticated;

-- Resolves a ticket. The cost is for office staff; a caretaker leaves it out
-- and the office adds it afterwards with set_ticket_cost().
create or replace function rentals.resolve_ticket(
  p_ticket_id uuid,
  p_note text default '',
  p_cost_centavos bigint default null,
  p_asset_condition text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.maintenance_tickets%rowtype := rentals.ticket_for_work(p_ticket_id);
  v_note text := btrim(coalesce(p_note, ''));
begin
  if char_length(v_note) > 2000 then
    raise exception 'Keep the note to 2,000 characters or fewer.' using errcode = 'P0001';
  end if;
  if p_cost_centavos is not null then
    if not (select rentals.is_staff()) then
      raise exception 'Only office staff enter the cost of a ticket.' using errcode = '42501';
    end if;
    if p_cost_centavos < 0 or p_cost_centavos > 100000000000 then
      raise exception 'Enter the cost, or leave it empty.' using errcode = 'P0001';
    end if;
  end if;
  if p_asset_condition is not null and (v_row.asset_id is null or p_asset_condition not in ('good', 'fair', 'damaged', 'missing')) then
    raise exception 'This ticket names no item, or the condition is not one of Good, Fair, Damaged or Missing.' using errcode = '22023';
  end if;
  perform set_config('rentals.ticket_rule', 'on', true);
  update rentals.maintenance_tickets t
  set status = 'resolved', resolution_note = v_note, cost_centavos = coalesce(p_cost_centavos, t.cost_centavos),
      closed_at = now(), closed_by = (select auth.uid())
  where t.id = p_ticket_id;
  perform set_config('rentals.ticket_rule', '', true);
  -- Rule 25
  if p_asset_condition is not null then
    perform rentals.asset_set_condition(v_row.asset_id, p_asset_condition, 'ticket', p_ticket_id, coalesce(nullif(v_note, ''), v_row.title));
  end if;
end
$$;

revoke all on function rentals.resolve_ticket(uuid, text, bigint, text) from public, anon;
grant execute on function rentals.resolve_ticket(uuid, text, bigint, text) to authenticated;

create or replace function rentals.cancel_ticket(p_ticket_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.maintenance_tickets%rowtype := rentals.ticket_for_work(p_ticket_id);
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if char_length(v_reason) < 3 or char_length(v_reason) > 2000 then
    raise exception 'Give a reason for cancelling the ticket.' using errcode = 'P0001';
  end if;
  perform set_config('rentals.ticket_rule', 'on', true);
  update rentals.maintenance_tickets t
  set status = 'cancelled', resolution_note = v_reason, closed_at = now(), closed_by = (select auth.uid())
  where t.id = p_ticket_id;
  perform set_config('rentals.ticket_rule', '', true);
end
$$;

revoke all on function rentals.cancel_ticket(uuid, text) from public, anon;
grant execute on function rentals.cancel_ticket(uuid, text) to authenticated;

-- A tenant takes back their own ticket while nobody has started on it.
create or replace function rentals.cancel_my_ticket(p_ticket_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.maintenance_tickets%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into v_row from rentals.maintenance_tickets t
  where t.id = p_ticket_id and t.reported_by = (select auth.uid()) and t.lease_id is not null
  for update;
  if not found then
    raise exception 'That ticket could not be found.' using errcode = 'P0002';
  end if;
  if v_row.status <> 'open' then
    raise exception 'Work on this ticket has started or it is closed, so it cannot be taken back here. Call the office.' using errcode = 'P0001';
  end if;
  perform set_config('rentals.ticket_rule', 'on', true);
  update rentals.maintenance_tickets t
  set status = 'cancelled', resolution_note = 'Cancelled by the tenant', closed_at = now(), closed_by = (select auth.uid())
  where t.id = p_ticket_id;
  perform set_config('rentals.ticket_rule', '', true);
end
$$;

revoke all on function rentals.cancel_my_ticket(uuid) from public, anon;
grant execute on function rentals.cancel_my_ticket(uuid) to authenticated;

-- The cost of a ticket: office staff, also after it is resolved (a bill that
-- arrives later). Each change is written to the audit log. Build step 17
-- turns the cost of a resolved ticket into one repairs expense (rule 72).
create or replace function rentals.set_ticket_cost(p_ticket_id uuid, p_cost_centavos bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.maintenance_tickets%rowtype;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff enter the cost of a ticket.' using errcode = '42501';
  end if;
  v_row := rentals.ticket_for_work(p_ticket_id, false);
  if v_row.status = 'cancelled' then
    raise exception 'A cancelled ticket has no cost.' using errcode = 'P0001';
  end if;
  if p_cost_centavos is null or p_cost_centavos < 0 or p_cost_centavos > 100000000000 then
    raise exception 'Enter the cost, or 0 for none.' using errcode = 'P0001';
  end if;
  if v_row.cost_centavos is not distinct from p_cost_centavos then
    return;
  end if;
  perform set_config('rentals.ticket_rule', 'on', true);
  update rentals.maintenance_tickets t set cost_centavos = p_cost_centavos where t.id = p_ticket_id;
  perform set_config('rentals.ticket_rule', '', true);
  perform rentals.audit_write(
    'ticket.cost_set', 'maintenance_tickets', p_ticket_id::text,
    jsonb_build_object('cost_centavos', v_row.cost_centavos), jsonb_build_object('cost_centavos', p_cost_centavos)
  );
end
$$;

revoke all on function rentals.set_ticket_cost(uuid, bigint) from public, anon;
grant execute on function rentals.set_ticket_cost(uuid, bigint) to authenticated;

-- A tenant's own tickets, without the cost.
create or replace function rentals.my_tickets()
returns table (
  id uuid,
  number bigint,
  lease_id uuid,
  unit_id uuid,
  bed_id uuid,
  title text,
  description text,
  status text,
  resolution_note text,
  photos text[],
  created_at timestamptz,
  closed_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select t.id, t.number, t.lease_id, t.unit_id, t.bed_id, t.title, t.description, t.status, t.resolution_note, t.photos, t.created_at, t.closed_at
  from rentals.maintenance_tickets t
  where t.reported_by = (select auth.uid()) and t.lease_id is not null
  order by t.created_at desc
  limit 200
$$;

revoke all on function rentals.my_tickets() from public, anon;
grant execute on function rentals.my_tickets() to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security: office staff read everything, a caretaker reads the
-- tickets of assigned properties. A tenant reads through my_tickets(), which
-- leaves the cost out. All writes go through the functions above.
-- ---------------------------------------------------------------------------

alter table rentals.maintenance_tickets enable row level security;
revoke all on rentals.maintenance_tickets from public, anon, authenticated;
grant select on rentals.maintenance_tickets to authenticated;
grant select, insert, update on rentals.maintenance_tickets to app_rentals;

drop policy if exists maintenance_tickets_select_office on rentals.maintenance_tickets;
create policy maintenance_tickets_select_office on rentals.maintenance_tickets
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists maintenance_tickets_select_caretaker on rentals.maintenance_tickets;
create policy maintenance_tickets_select_caretaker on rentals.maintenance_tickets
  for select to authenticated
  using (rentals.is_assigned_to(property_id));

-- ---------------------------------------------------------------------------
-- Rule 27: ticket photos join the files a linked person may open: the
-- property's caretakers, and the tenant who reported the ticket.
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
  or exists (
    select 1 from rentals.inspection_items s
    join rentals.inspections i on i.id = s.inspection_id
    where p_name = any (s.photos)
      and (rentals.is_assigned_to(i.property_id) or rentals.is_own_inspection(i.id))
  )
  or exists (
    select 1 from rentals.maintenance_tickets t
    where p_name = any (t.photos)
      and (rentals.is_assigned_to(t.property_id) or (t.lease_id is not null and t.reported_by = (select auth.uid())))
  )
$$;

revoke all on function rentals.private_file_readable(text) from public, anon;
grant execute on function rentals.private_file_readable(text) to authenticated, app_rentals;
