-- Triple R Rentals · build step 15 · move-in and move-out checklists, damage
-- summary, deposit settlement.
-- SPEC §5.4 (tables inspections, inspection_items, deposit_transactions) and
-- rules 14, 19 to 22, 25 to 27, 41 and 49.
--
--   rule 14  activating a lease creates a draft move-in checklist, in the
--            same transaction (a trigger on leases)
--   rule 19  a lease is ended only after its move-out checklist is completed
--   rule 20  a move-in checklist lists every area and asset; each item gets
--            a condition and at least one photo; a caretaker or staff
--            complete it, the tenant acknowledges it, and a completed
--            checklist cannot be edited
--   rule 21  a move-out checklist starts as a copy of the move-in checklist;
--            items that got worse can carry a damage amount
--   rule 22  completing a move-out checklist: each damage amount is one
--            deposit deduction; unpaid charges are deducted next; what
--            remains is refunded; each step writes deposit_transactions and
--            the ledger; damage beyond the deposit becomes one damage charge
--   rule 25  a completed checklist sets the condition of the assets it lists
--   rule 26  a completed checklist, a deposit deduction and a deposit refund
--            are written to audit_log
--   rule 27  checklist photos are in the private bucket
--   rule 49  check-in opens the move-in checklist
--
-- Who does what (SPEC §4):
--   caretaker (assigned property)  fills in a checklist, completes a move-in
--                                  checklist, starts a move-out checklist
--   office staff                   all of that, and: damage amounts,
--                                  completing a move-out checklist (it moves
--                                  money), refunding a deposit
--   tenant                         reads the completed checklists of their
--                                  own leases and acknowledges them; reads
--                                  their own deposit record
--
-- Choices made where the spec is silent (listed in the build report):
--   * A move-out checklist is completed by office staff, because completing
--     it deducts money; a caretaker has no money screens.
--   * "Unpaid charges" taken from the deposit are those not in the future
--     (the same line end_lease draws when it voids future charges). They are
--     paid by a payment of method `deposit`, so each charge shows as paid and
--     has a receipt. That payment is no new money: its ledger line is the
--     deposit deduction, with direction `none`. An unpaid part of the deposit
--     charge itself is not "paid" this way.
--   * The refund of what remains is recorded by office staff when the money
--     is really handed back (cash, bank transfer or e-wallet). Nothing is
--     marked refunded by itself. Staff refund up to the staff refund limit;
--     an admin refunds more.
--   * The areas of a checklist come from the setting `checklist_areas` (one
--     per line, empty until the owner fills it) plus one item per asset.

insert into rentals.settings (key, value, is_public) values
  ('checklist_areas', '""'::jsonb, false)  -- one area per line, for example Walls, Floor, Door
on conflict (key) do nothing;

-- ---------------------------------------------------------------------------
-- inspections and their items
-- ---------------------------------------------------------------------------

create table if not exists rentals.inspections (
  id uuid primary key default gen_random_uuid(),
  lease_id uuid not null references rentals.leases (id) on delete restrict,
  kind text not null constraint inspections_kind_check check (kind in ('move_in', 'move_out')),
  status text not null default 'draft' constraint inspections_status_check check (status in ('draft', 'completed')),
  property_id uuid not null,
  unit_id uuid references rentals.units (id) on delete restrict,
  bed_id uuid references rentals.beds (id) on delete restrict,
  done_by uuid,
  completed_at timestamptz,
  tenant_acknowledged_at timestamptz,
  tenant_acknowledged_by uuid,
  -- Move-out only: the damage summary and what happened to the deposit, as it was when completed.
  summary jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  constraint inspections_one_per_kind unique (lease_id, kind),
  constraint inspections_one_place check (num_nonnulls(unit_id, bed_id) = 1),
  constraint inspections_completed_check check ((status = 'completed') = (completed_at is not null))
);

create index if not exists inspections_property_idx on rentals.inspections (property_id, status);

create table if not exists rentals.inspection_items (
  id uuid primary key default gen_random_uuid(),
  inspection_id uuid not null references rentals.inspections (id) on delete cascade,
  label text not null constraint inspection_items_label_check check (char_length(btrim(label)) between 1 and 200),
  asset_id uuid references rentals.assets (id) on delete restrict,
  condition text constraint inspection_items_condition_check check (condition in ('good', 'fair', 'damaged', 'missing')),
  note text not null default '' constraint inspection_items_note_length check (char_length(note) <= 1000),
  -- Object names in the private bucket, each under the folder of the person who took it.
  photos text[] not null default '{}'
    constraint inspection_items_photos_check check (
      cardinality(photos) <= 10
      and array_to_string(photos, ' ') ~ '^([0-9a-f-]{36}/checklists/[0-9a-f-]{36}\.(jpg|png|webp)( |$))*$'
    ),
  damage_centavos bigint not null default 0 constraint inspection_items_damage_check check (damage_centavos >= 0),
  -- Move-out only: what the move-in checklist said (rule 21).
  move_in_condition text
    constraint inspection_items_move_in_condition_check check (move_in_condition in ('good', 'fair', 'damaged', 'missing')),
  move_in_item_id uuid,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists inspection_items_inspection_idx on rentals.inspection_items (inspection_id, sort_order);
create index if not exists inspection_items_asset_idx on rentals.inspection_items (asset_id);

drop trigger if exists inspections_touch on rentals.inspections;
create trigger inspections_touch
  before update on rentals.inspections
  for each row execute function rentals.touch();

drop trigger if exists inspection_items_touch on rentals.inspection_items;
create trigger inspection_items_touch
  before update on rentals.inspection_items
  for each row execute function rentals.touch();

-- Rule 20: a checklist changes only inside a rule, and not at all once it is
-- completed, except for the tenant's acknowledgement.
create or replace function rentals.inspections_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rule boolean := coalesce(current_setting('rentals.inspection_rule', true), '') = 'on';
  v_status text;
begin
  if not v_rule then
    raise exception 'A checklist is changed only on its own screen.' using errcode = 'P0001';
  end if;
  if tg_table_name = 'inspections' then
    if tg_op = 'DELETE' then
      raise exception 'A checklist is not deleted.' using errcode = 'P0001';
    end if;
    if tg_op = 'UPDATE' and old.status = 'completed' and (
      new.status <> 'completed' or new.kind <> old.kind or new.lease_id <> old.lease_id
      or new.done_by is distinct from old.done_by or new.completed_at is distinct from old.completed_at
      or new.summary is distinct from old.summary
      or (old.tenant_acknowledged_at is not null and new.tenant_acknowledged_at is distinct from old.tenant_acknowledged_at)
    ) then
      raise exception 'A completed checklist cannot be edited.' using errcode = 'P0001';
    end if;
    return new;
  end if;
  select i.status into v_status from rentals.inspections i
  where i.id = case when tg_op = 'DELETE' then old.inspection_id else new.inspection_id end;
  if v_status = 'completed' then
    raise exception 'A completed checklist cannot be edited.' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$$;

revoke all on function rentals.inspections_guard() from public, anon, authenticated;

drop trigger if exists inspections_guard on rentals.inspections;
create trigger inspections_guard
  before insert or update or delete on rentals.inspections
  for each row execute function rentals.inspections_guard();

drop trigger if exists inspection_items_guard on rentals.inspection_items;
create trigger inspection_items_guard
  before insert or update or delete on rentals.inspection_items
  for each row execute function rentals.inspections_guard();

-- Worse is a higher number.
create or replace function rentals.condition_rank(p_condition text)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case p_condition when 'good' then 0 when 'fair' then 1 when 'damaged' then 2 when 'missing' then 3 else 0 end
$$;

revoke all on function rentals.condition_rank(text) from public, anon, authenticated;

-- Internal: makes the checklist of a lease, with its items. Returns the one
-- that exists when there is one.
create or replace function rentals.inspection_create(p_lease_id uuid, p_kind text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease rentals.leases%rowtype;
  v_previous text := coalesce(current_setting('rentals.inspection_rule', true), '');
  v_id uuid;
  v_move_in uuid;
  v_areas text;
  v_order integer := 0;
begin
  select i.id into v_id from rentals.inspections i where i.lease_id = p_lease_id and i.kind = p_kind;
  if v_id is not null then
    return v_id;
  end if;
  select * into v_lease from rentals.leases l where l.id = p_lease_id;
  if not found then
    raise exception 'That lease could not be found.' using errcode = 'P0002';
  end if;

  perform set_config('rentals.inspection_rule', 'on', true);
  insert into rentals.inspections (lease_id, kind, property_id, unit_id, bed_id, created_by)
  values (p_lease_id, p_kind, rentals.place_property(v_lease.unit_id, v_lease.bed_id), v_lease.unit_id, v_lease.bed_id, (select auth.uid()))
  returning id into v_id;

  if p_kind = 'move_out' then
    select i.id into v_move_in from rentals.inspections i where i.lease_id = p_lease_id and i.kind = 'move_in';
  end if;

  if v_move_in is not null then
    -- Rule 21: a copy of the move-in checklist.
    insert into rentals.inspection_items (inspection_id, label, asset_id, move_in_condition, move_in_item_id, sort_order)
    select v_id, s.label, s.asset_id, s.condition, s.id, s.sort_order
    from rentals.inspection_items s where s.inspection_id = v_move_in;
    select coalesce(max(s.sort_order), 0) into v_order from rentals.inspection_items s where s.inspection_id = v_id;
  else
    v_areas := rentals.setting_text('checklist_areas', '');
    insert into rentals.inspection_items (inspection_id, label, sort_order)
    select v_id, left(y.line, 200), (row_number() over (order by y.n))::integer
    from (
      select distinct on (lower(btrim(x.line))) btrim(x.line) as line, x.n
      from regexp_split_to_table(v_areas, E'\r?\n') with ordinality as x(line, n)
      where btrim(x.line) <> ''
      order by lower(btrim(x.line)), x.n
    ) y;
    select coalesce(max(s.sort_order), 0) into v_order from rentals.inspection_items s where s.inspection_id = v_id;
  end if;

  -- Every asset of the place that is not on the list yet (rule 20).
  insert into rentals.inspection_items (inspection_id, label, asset_id, sort_order)
  select v_id, a.name, a.id, v_order + (row_number() over (order by a.name, a.id))::integer
  from rentals.assets a
  where a.active
    and a.unit_id is not distinct from v_lease.unit_id and a.bed_id is not distinct from v_lease.bed_id
    and not exists (select 1 from rentals.inspection_items s where s.inspection_id = v_id and s.asset_id = a.id);

  if not exists (select 1 from rentals.inspection_items s where s.inspection_id = v_id) then
    insert into rentals.inspection_items (inspection_id, label, sort_order) values (v_id, 'General condition', 1);
  end if;
  perform set_config('rentals.inspection_rule', v_previous, true);
  return v_id;
end
$$;

revoke all on function rentals.inspection_create(uuid, text) from public, anon, authenticated;

-- Rule 14: a lease that becomes active gets its draft move-in checklist in
-- the same transaction.
create or replace function rentals.leases_make_move_in()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'active' and (tg_op = 'INSERT' or old.status is distinct from 'active') then
    perform rentals.inspection_create(new.id, 'move_in');
  end if;
  return new;
end
$$;

revoke all on function rentals.leases_make_move_in() from public, anon, authenticated;

drop trigger if exists leases_make_move_in_insert on rentals.leases;
create trigger leases_make_move_in_insert
  after insert on rentals.leases
  for each row execute function rentals.leases_make_move_in();

drop trigger if exists leases_make_move_in_update on rentals.leases;
create trigger leases_make_move_in_update
  after update of status on rentals.leases
  for each row
  when (old.status is distinct from new.status)
  execute function rentals.leases_make_move_in();

-- Internal: the checklist, locked, for a caller who may work on it.
create or replace function rentals.inspection_for_work(p_inspection_id uuid, p_draft_only boolean default true)
returns rentals.inspections
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.inspections%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into v_row from rentals.inspections i where i.id = p_inspection_id for update;
  if not found or not rentals.can_work_on(v_row.property_id) then
    raise exception 'That checklist could not be found.' using errcode = 'P0002';
  end if;
  if p_draft_only and v_row.status <> 'draft' then
    raise exception 'A completed checklist cannot be edited.' using errcode = 'P0001';
  end if;
  return v_row;
end
$$;

revoke all on function rentals.inspection_for_work(uuid, boolean) from public, anon, authenticated;

-- Opens the move-in checklist of an active lease (it exists from activation;
-- a lease activated before this step gets one here).
create or replace function rentals.open_move_in(p_lease_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease rentals.leases%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into v_lease from rentals.leases l where l.id = p_lease_id for update;
  if not found or not rentals.can_work_on(rentals.place_property(v_lease.unit_id, v_lease.bed_id)) then
    raise exception 'That lease could not be found.' using errcode = 'P0002';
  end if;
  if v_lease.status not in ('active', 'ended') then
    raise exception 'A checklist belongs to a lease that was activated.' using errcode = 'P0001';
  end if;
  return rentals.inspection_create(p_lease_id, 'move_in');
end
$$;

revoke all on function rentals.open_move_in(uuid) from public, anon;
grant execute on function rentals.open_move_in(uuid) to authenticated;

-- Rule 21: starts the move-out checklist of an active lease.
create or replace function rentals.start_move_out(p_lease_id uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease rentals.leases%rowtype;
  v_id uuid;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into v_lease from rentals.leases l where l.id = p_lease_id for update;
  if not found or not rentals.can_work_on(rentals.place_property(v_lease.unit_id, v_lease.bed_id)) then
    raise exception 'That lease could not be found.' using errcode = 'P0002';
  end if;
  select i.id into v_id from rentals.inspections i where i.lease_id = p_lease_id and i.kind = 'move_out';
  if v_id is not null then
    return v_id;
  end if;
  if v_lease.status <> 'active' then
    raise exception 'A move-out checklist is started on an active lease.' using errcode = 'P0001';
  end if;
  return rentals.inspection_create(p_lease_id, 'move_out');
end
$$;

revoke all on function rentals.start_move_out(uuid) from public, anon;
grant execute on function rentals.start_move_out(uuid) to authenticated;

create or replace function rentals.add_inspection_item(p_inspection_id uuid, p_label text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.inspections%rowtype := rentals.inspection_for_work(p_inspection_id);
  v_label text := btrim(coalesce(p_label, ''));
  v_id uuid;
begin
  if char_length(v_label) < 1 or char_length(v_label) > 200 then
    raise exception 'Name the area or item, in 200 characters or fewer.' using errcode = 'P0001';
  end if;
  if (select count(*) from rentals.inspection_items s where s.inspection_id = p_inspection_id) >= 200 then
    raise exception 'This checklist is full.' using errcode = 'P0001';
  end if;
  perform set_config('rentals.inspection_rule', 'on', true);
  insert into rentals.inspection_items (inspection_id, label, sort_order)
  values (p_inspection_id, v_label,
    (select coalesce(max(s.sort_order), 0) + 1 from rentals.inspection_items s where s.inspection_id = p_inspection_id))
  returning id into v_id;
  perform set_config('rentals.inspection_rule', '', true);
  return v_id;
end
$$;

revoke all on function rentals.add_inspection_item(uuid, text) from public, anon;
grant execute on function rentals.add_inspection_item(uuid, text) to authenticated;

-- Only a line added by hand is removed: an asset, and a line copied from the
-- move-in checklist, stay (rules 20 and 21).
create or replace function rentals.remove_inspection_item(p_item_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item rentals.inspection_items%rowtype;
  v_row rentals.inspections%rowtype;
begin
  select * into v_item from rentals.inspection_items s where s.id = p_item_id;
  v_row := rentals.inspection_for_work(v_item.inspection_id);
  if v_item.asset_id is not null or v_item.move_in_item_id is not null then
    raise exception 'This line stays on the checklist: it is an asset of the place, or it was on the move-in checklist.' using errcode = 'P0001';
  end if;
  perform set_config('rentals.inspection_rule', 'on', true);
  delete from rentals.inspection_items s where s.id = p_item_id;
  perform set_config('rentals.inspection_rule', '', true);
end
$$;

revoke all on function rentals.remove_inspection_item(uuid) from public, anon;
grant execute on function rentals.remove_inspection_item(uuid) to authenticated;

-- Condition, note and photos of one line. A photo added here must be in the
-- caller's own folder; photos already on the line may stay or be dropped.
create or replace function rentals.save_inspection_item(p_item_id uuid, p_condition text, p_note text, p_photos text[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_item rentals.inspection_items%rowtype;
  v_row rentals.inspections%rowtype;
  v_note text := btrim(coalesce(p_note, ''));
  v_photos text[] := coalesce(p_photos, '{}');
  v_photo text;
  v_damage bigint;
begin
  select * into v_item from rentals.inspection_items s where s.id = p_item_id;
  v_row := rentals.inspection_for_work(v_item.inspection_id);
  if p_condition is not null and p_condition not in ('good', 'fair', 'damaged', 'missing') then
    raise exception 'Choose Good, Fair, Damaged or Missing.' using errcode = '22023';
  end if;
  if char_length(v_note) > 1000 then
    raise exception 'Keep the note to 1,000 characters or fewer.' using errcode = 'P0001';
  end if;
  if cardinality(v_photos) > 10 then
    raise exception 'A line holds up to 10 photos.' using errcode = 'P0001';
  end if;
  foreach v_photo in array v_photos loop
    if v_photo is null or v_photo !~ '^[0-9a-f-]{36}/checklists/[0-9a-f-]{36}\.(jpg|png|webp)$'
       or (not (v_photo = any (v_item.photos)) and left(v_photo, 36) <> v_uid::text) then
      raise exception 'A photo could not be attached. Upload it again.' using errcode = 'P0001';
    end if;
  end loop;
  -- A damage amount stays only while the item is worse than at move-in.
  v_damage := case
    when p_condition is not null and rentals.condition_rank(p_condition) > rentals.condition_rank(v_item.move_in_condition)
      then v_item.damage_centavos
    else 0 end;
  perform set_config('rentals.inspection_rule', 'on', true);
  update rentals.inspection_items s
  set condition = p_condition, note = v_note, photos = v_photos, damage_centavos = v_damage
  where s.id = p_item_id;
  perform set_config('rentals.inspection_rule', '', true);
end
$$;

revoke all on function rentals.save_inspection_item(uuid, text, text, text[]) from public, anon;
grant execute on function rentals.save_inspection_item(uuid, text, text, text[]) to authenticated;

-- Rule 21: a damage amount, on a move-out line that got worse. Office staff.
create or replace function rentals.set_item_damage(p_item_id uuid, p_amount_centavos bigint)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_item rentals.inspection_items%rowtype;
  v_row rentals.inspections%rowtype;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can set a damage amount.' using errcode = '42501';
  end if;
  select * into v_item from rentals.inspection_items s where s.id = p_item_id;
  v_row := rentals.inspection_for_work(v_item.inspection_id);
  if v_row.kind <> 'move_out' then
    raise exception 'A damage amount belongs to a move-out checklist.' using errcode = 'P0001';
  end if;
  if p_amount_centavos is null or p_amount_centavos < 0 or p_amount_centavos > 100000000000 then
    raise exception 'Enter the damage amount, or 0 for none.' using errcode = 'P0001';
  end if;
  if p_amount_centavos > 0
     and (v_item.condition is null or rentals.condition_rank(v_item.condition) <= rentals.condition_rank(v_item.move_in_condition)) then
    raise exception 'A damage amount is for an item that is worse than at move-in. Set its move-out condition first.' using errcode = 'P0001';
  end if;
  perform set_config('rentals.inspection_rule', 'on', true);
  update rentals.inspection_items s set damage_centavos = p_amount_centavos where s.id = p_item_id;
  perform set_config('rentals.inspection_rule', '', true);
end
$$;

revoke all on function rentals.set_item_damage(uuid, bigint) from public, anon;
grant execute on function rentals.set_item_damage(uuid, bigint) to authenticated;

-- ---------------------------------------------------------------------------
-- deposit_transactions: what happened to the security deposit of a lease.
-- Append-only. `received` rows follow the payments applied to the deposit
-- charge (negative when one is taken back); `deduction` and `refund` rows
-- are positive amounts that come off what is held.
-- ---------------------------------------------------------------------------

create table if not exists rentals.deposit_transactions (
  id uuid primary key default gen_random_uuid(),
  lease_id uuid not null references rentals.leases (id) on delete restrict,
  type text not null constraint deposit_transactions_type_check check (type in ('received', 'deduction', 'refund')),
  amount_centavos bigint not null,
  reason text not null default '' constraint deposit_transactions_reason_length check (char_length(reason) <= 500),
  inspection_item_id uuid references rentals.inspection_items (id) on delete restrict,
  charge_id uuid references rentals.charges (id) on delete restrict,
  payment_id uuid references rentals.payments (id) on delete restrict,
  -- For a refund: how the money was handed back.
  method text constraint deposit_transactions_method_check check (method in ('cash', 'bank', 'ewallet')),
  reference text not null default '' constraint deposit_transactions_reference_length check (char_length(reference) <= 100),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),  -- by convention; never changes
  constraint deposit_transactions_amount_check check (amount_centavos <> 0 and (type = 'received' or amount_centavos > 0)),
  constraint deposit_transactions_refund_method check ((type = 'refund') = (method is not null))
);

create index if not exists deposit_transactions_lease_idx on rentals.deposit_transactions (lease_id, created_at);

drop trigger if exists deposit_transactions_append_only on rentals.deposit_transactions;
create trigger deposit_transactions_append_only
  before update or delete on rentals.deposit_transactions
  for each row execute function rentals.refuse_change();

drop trigger if exists deposit_transactions_no_truncate on rentals.deposit_transactions;
create trigger deposit_transactions_no_truncate
  before truncate on rentals.deposit_transactions
  for each statement execute function rentals.refuse_change();

-- What is held of a lease's deposit now.
create or replace function rentals.deposit_held(p_lease_id uuid)
returns bigint
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(case when d.type = 'received' then d.amount_centavos else -d.amount_centavos end), 0)::bigint
  from rentals.deposit_transactions d where d.lease_id = p_lease_id
$$;

revoke all on function rentals.deposit_held(uuid) from public, anon, authenticated;

-- Internal: one deposit row and its ledger line (rule 41). Returns the row's id.
create or replace function rentals.deposit_write(
  p_lease_id uuid,
  p_type text,
  p_amount_centavos bigint,
  p_reason text,
  p_inspection_item_id uuid default null,
  p_charge_id uuid default null,
  p_payment_id uuid default null,
  p_method text default null,
  p_reference text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into rentals.deposit_transactions (lease_id, type, amount_centavos, reason, inspection_item_id, charge_id, payment_id, method, reference, created_by)
  values (p_lease_id, p_type, p_amount_centavos, left(coalesce(p_reason, ''), 500), p_inspection_item_id, p_charge_id, p_payment_id, p_method,
          coalesce(p_reference, ''), (select auth.uid()))
  returning id into v_id;
  insert into rentals.ledger_entries (type, amount_centavos, direction, lease_id, tenant_id, payment_id, deposit_transaction_id, charge_id, note, created_by)
  values (
    case when p_type = 'received' and p_amount_centavos > 0 then 'deposit_received'
         when p_type = 'received' then 'void'
         when p_type = 'deduction' then 'deposit_deduction'
         else 'deposit_refund' end,
    abs(p_amount_centavos),
    -- The money of a deposit came in with its payment; only a refund moves money again.
    case when p_type = 'refund' then 'out' else 'none' end,
    p_lease_id, (select l.tenant_id from rentals.leases l where l.id = p_lease_id), p_payment_id, v_id, p_charge_id,
    left(coalesce(p_reason, ''), 500), (select auth.uid())
  );
  return v_id;
end
$$;

revoke all on function rentals.deposit_write(uuid, text, bigint, text, uuid, uuid, uuid, text, text) from public, anon, authenticated;

-- Money applied to (or taken back off) a deposit charge is the deposit received.
create or replace function rentals.payment_allocations_track_deposit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease uuid;
begin
  select c.lease_id into v_lease from rentals.charges c where c.id = new.charge_id and c.type = 'deposit';
  if v_lease is not null then
    perform rentals.deposit_write(
      v_lease, 'received', new.amount_centavos,
      case when new.amount_centavos > 0 then 'Security deposit received' else 'Security deposit payment taken back' end,
      null, new.charge_id, new.payment_id
    );
  end if;
  return new;
end
$$;

revoke all on function rentals.payment_allocations_track_deposit() from public, anon, authenticated;

drop trigger if exists payment_allocations_track_deposit on rentals.payment_allocations;
create trigger payment_allocations_track_deposit
  after insert on rentals.payment_allocations
  for each row execute function rentals.payment_allocations_track_deposit();

-- Deposits paid before this step: one `received` row per lease, for what is
-- applied to its deposit charges now. Runs once (a lease that has rows is skipped).
do $$
declare
  v_row record;
begin
  for v_row in
    select c.lease_id, sum(a.amount_centavos)::bigint as net
    from rentals.payment_allocations a
    join rentals.charges c on c.id = a.charge_id
    where c.type = 'deposit'
      and not exists (select 1 from rentals.deposit_transactions d where d.lease_id = c.lease_id)
    group by c.lease_id
    having sum(a.amount_centavos) > 0
  loop
    perform rentals.deposit_write(v_row.lease_id, 'received', v_row.net, 'Security deposit received (carried over)');
  end loop;
end
$$;

-- ---------------------------------------------------------------------------
-- A payment of method `deposit`: unpaid charges paid out of the deposit
-- (rule 22). It is no new money, so it is never refunded.
-- ---------------------------------------------------------------------------

alter table rentals.payments drop constraint if exists payments_method_check;
alter table rentals.payments add constraint payments_method_check
  check (method in ('gateway', 'cash', 'bank', 'ewallet', 'deposit'));

create or replace function rentals.refunds_not_on_deposit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (select 1 from rentals.payments p where p.id = new.payment_id and p.method = 'deposit') then
    raise exception 'This payment came out of the security deposit, so there is nothing to refund on it. A deposit is refunded under Deposits.'
      using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.refunds_not_on_deposit() from public, anon, authenticated;

drop trigger if exists refunds_not_on_deposit on rentals.refunds;
create trigger refunds_not_on_deposit
  before insert on rentals.refunds
  for each row execute function rentals.refunds_not_on_deposit();

-- Internal, rule 22: settles the deposit of a lease against a move-out
-- checklist. Returns the summary.
create or replace function rentals.deposit_settle(p_inspection_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.inspections%rowtype;
  v_lease rentals.leases%rowtype;
  v_today date := rentals.manila_today();
  v_held bigint;
  v_before bigint;
  v_take bigint;
  v_excess bigint := 0;
  v_damage_total bigint := 0;
  v_damage_charge uuid;
  v_item record;
  v_charge record;
  v_damages jsonb := '[]'::jsonb;
  v_charges jsonb := '[]'::jsonb;
  v_charges_total bigint := 0;
  v_payment uuid;
  v_tx uuid;
begin
  select * into v_row from rentals.inspections i where i.id = p_inspection_id;
  select * into v_lease from rentals.leases l where l.id = v_row.lease_id for update;
  v_held := rentals.deposit_held(v_lease.id);
  v_before := v_held;

  -- 1. Each damage amount is one deduction.
  for v_item in
    select s.id, s.label, s.damage_centavos from rentals.inspection_items s
    where s.inspection_id = p_inspection_id and s.damage_centavos > 0
    order by s.sort_order, s.id
  loop
    v_take := least(greatest(v_held, 0), v_item.damage_centavos);
    if v_take > 0 then
      v_tx := rentals.deposit_write(v_lease.id, 'deduction', v_take, 'Damage: ' || v_item.label, v_item.id);
      perform rentals.audit_write(
        'deposit.deducted', 'deposit_transactions', v_tx::text, null,
        jsonb_build_object('lease_id', v_lease.id, 'amount_centavos', v_take, 'inspection_item_id', v_item.id), 'Damage'
      );
      v_held := v_held - v_take;
    end if;
    v_excess := v_excess + (v_item.damage_centavos - v_take);
    v_damage_total := v_damage_total + v_item.damage_centavos;
    v_damages := v_damages || jsonb_build_array(jsonb_build_object(
      'label', v_item.label, 'amount_centavos', v_item.damage_centavos, 'deducted_centavos', v_take));
  end loop;

  -- 2. Unpaid charges, oldest first (rule 37). Future charges are left: ending the lease voids them.
  if v_held > 0 then
    for v_charge in
      select c.id, c.amount_centavos - c.paid_centavos as balance,
             coalesce(nullif(c.description, ''), initcap(replace(c.type, '_', ' '))) as label
      from rentals.charges c
      where c.lease_id = v_lease.id and c.status in ('unpaid', 'partial')
        and c.type <> 'deposit'
        and coalesce(c.period_start, c.due_date) <= v_today
      order by c.due_date, rentals.charge_type_rank(c.type), c.created_at, c.id
      for update
    loop
      exit when v_held <= 0;
      v_take := least(v_held, v_charge.balance);
      if v_take > 0 then
        v_charges := v_charges || jsonb_build_array(jsonb_build_object(
          'charge_id', v_charge.id, 'label', v_charge.label, 'deducted_centavos', v_take));
        v_charges_total := v_charges_total + v_take;
        v_held := v_held - v_take;
      end if;
    end loop;
    if v_charges_total > 0 then
      insert into rentals.payments (lease_id, payer_id, method, amount_centavos, status, paid_on, note, received_by, received_at, created_by)
      values (
        v_lease.id, (select t.profile_id from rentals.tenants t where t.id = v_lease.tenant_id), 'deposit', v_charges_total,
        'confirmed', v_today, 'Taken from the security deposit at move-out', (select auth.uid()), now(), (select auth.uid())
      )
      returning id into v_payment;
      for v_charge in select * from jsonb_to_recordset(v_charges) as x(charge_id uuid, label text, deducted_centavos bigint) loop
        insert into rentals.payment_allocations (payment_id, charge_id, amount_centavos, reason)
        values (v_payment, v_charge.charge_id, v_charge.deducted_centavos, 'From the security deposit');
        v_tx := rentals.deposit_write(v_lease.id, 'deduction', v_charge.deducted_centavos, 'Unpaid charge: ' || v_charge.label, null, v_charge.charge_id, v_payment);
        perform rentals.audit_write(
          'deposit.deducted', 'deposit_transactions', v_tx::text, null,
          jsonb_build_object('lease_id', v_lease.id, 'amount_centavos', v_charge.deducted_centavos, 'charge_id', v_charge.charge_id), 'Unpaid charge'
        );
      end loop;
      perform rentals.receipt_issue(v_payment);
    end if;
  end if;

  -- 3. Damage beyond the deposit is one damage charge.
  if v_excess > 0 then
    insert into rentals.charges (lease_id, type, amount_centavos, due_date, description, source_table, source_id)
    values (v_lease.id, 'damage', v_excess, v_today, 'Damage beyond the security deposit', 'inspections', p_inspection_id)
    returning id into v_damage_charge;
  end if;

  return jsonb_build_object(
    'deposit_before_centavos', v_before,
    'damages', v_damages,
    'damage_total_centavos', v_damage_total,
    'damage_charge_centavos', v_excess,
    'damage_charge_id', v_damage_charge,
    'charges', v_charges,
    'charges_deducted_centavos', v_charges_total,
    'to_refund_centavos', greatest(v_held, 0)
  );
end
$$;

revoke all on function rentals.deposit_settle(uuid) from public, anon, authenticated;

-- Rules 20 and 22: completes a checklist.
create or replace function rentals.complete_inspection(p_inspection_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.inspections%rowtype := rentals.inspection_for_work(p_inspection_id);
  v_missing integer;
  v_item record;
  v_summary jsonb;
begin
  if v_row.kind = 'move_out' then
    if not (select rentals.is_staff()) then
      raise exception 'Only office staff can complete a move-out checklist, because it settles the deposit.' using errcode = '42501';
    end if;
    if not exists (select 1 from rentals.leases l where l.id = v_row.lease_id and l.status = 'active') then
      raise exception 'This lease is no longer active.' using errcode = 'P0001';
    end if;
  end if;
  if not exists (select 1 from rentals.inspection_items s where s.inspection_id = p_inspection_id) then
    raise exception 'This checklist has no lines. Add at least one.' using errcode = 'P0001';
  end if;
  select count(*) into v_missing from rentals.inspection_items s
  where s.inspection_id = p_inspection_id and (s.condition is null or cardinality(s.photos) = 0);
  if v_missing > 0 then
    raise exception '% of the lines still need a condition and at least one photo.', v_missing using errcode = 'P0001';
  end if;

  if v_row.kind = 'move_out' then
    v_summary := rentals.deposit_settle(p_inspection_id);
  end if;

  perform set_config('rentals.inspection_rule', 'on', true);
  update rentals.inspections i
  set status = 'completed', completed_at = now(), done_by = (select auth.uid()), summary = v_summary
  where i.id = p_inspection_id;
  perform set_config('rentals.inspection_rule', '', true);

  -- Rule 25
  for v_item in
    select s.id, s.asset_id, s.condition, s.note from rentals.inspection_items s
    where s.inspection_id = p_inspection_id and s.asset_id is not null
  loop
    perform rentals.asset_set_condition(v_item.asset_id, v_item.condition, 'inspection', p_inspection_id, v_item.note);
  end loop;

  perform rentals.audit_write(
    'inspection.completed', 'inspections', p_inspection_id::text, null,
    jsonb_build_object('lease_id', v_row.lease_id, 'kind', v_row.kind, 'summary', v_summary)
  );
  return coalesce(v_summary, '{}'::jsonb);
end
$$;

revoke all on function rentals.complete_inspection(uuid) from public, anon;
grant execute on function rentals.complete_inspection(uuid) to authenticated;

-- Rule 20: the tenant of the lease acknowledges a completed checklist, once.
create or replace function rentals.acknowledge_inspection(p_inspection_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.inspections%rowtype;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select i.* into v_row from rentals.inspections i
  join rentals.leases l on l.id = i.lease_id
  where i.id = p_inspection_id and i.status = 'completed' and l.tenant_id = (select rentals.my_tenant_id())
  for update of i;
  if not found then
    raise exception 'That checklist could not be found.' using errcode = 'P0002';
  end if;
  if v_row.tenant_acknowledged_at is not null then
    return;
  end if;
  perform set_config('rentals.inspection_rule', 'on', true);
  update rentals.inspections i set tenant_acknowledged_at = now(), tenant_acknowledged_by = (select auth.uid())
  where i.id = p_inspection_id;
  perform set_config('rentals.inspection_rule', '', true);
end
$$;

revoke all on function rentals.acknowledge_inspection(uuid) from public, anon;
grant execute on function rentals.acknowledge_inspection(uuid) to authenticated;

-- Rule 22: what remains of the deposit is handed back. Office staff record
-- it when the money has really gone out; nothing is refunded by itself.
create or replace function rentals.refund_deposit(
  p_lease_id uuid,
  p_amount_centavos bigint,
  p_method text,
  p_reference text default '',
  p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_lease rentals.leases%rowtype;
  v_held bigint;
  v_limit bigint := greatest(0, rentals.setting_number('staff_refund_limit_centavos', 500000))::bigint;
  v_before bigint;
  v_note text := btrim(coalesce(p_note, ''));
  v_id uuid;
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Only office staff can refund a deposit.' using errcode = '42501';
  end if;
  select * into v_lease from rentals.leases l where l.id = p_lease_id for update;
  if not found then
    raise exception 'That lease could not be found.' using errcode = 'P0002';
  end if;
  if not exists (
    select 1 from rentals.inspections i where i.lease_id = p_lease_id and i.kind = 'move_out' and i.status = 'completed'
  ) then
    raise exception 'A deposit is refunded after the move-out checklist is completed.' using errcode = 'P0001';
  end if;
  if p_method is null or p_method not in ('cash', 'bank', 'ewallet') then
    raise exception 'Choose cash, bank transfer or e-wallet.' using errcode = '22023';
  end if;
  if char_length(coalesce(p_reference, '')) > 100 or char_length(v_note) > 400 then
    raise exception 'The reference or the note is too long.' using errcode = 'P0001';
  end if;
  v_held := rentals.deposit_held(p_lease_id);
  if p_amount_centavos is null or p_amount_centavos <= 0 then
    raise exception 'Enter the amount handed back.' using errcode = 'P0001';
  end if;
  if p_amount_centavos > v_held then
    raise exception 'That is more than what is held of this deposit (%).', rentals.pesos(greatest(v_held, 0)) using errcode = 'P0001';
  end if;
  if not (select rentals.is_admin()) then
    select coalesce(sum(d.amount_centavos), 0) into v_before
    from rentals.deposit_transactions d where d.lease_id = p_lease_id and d.type = 'refund';
    if v_before + p_amount_centavos > v_limit then
      raise exception 'Staff may refund up to % of one deposit. A larger refund needs an admin.', rentals.pesos(v_limit)
        using errcode = '42501';
    end if;
  end if;
  v_id := rentals.deposit_write(
    p_lease_id, 'refund', p_amount_centavos,
    'Deposit refunded' || case when v_note <> '' then ': ' || v_note else '' end,
    null, null, null, p_method, btrim(coalesce(p_reference, ''))
  );
  perform rentals.audit_write(
    'deposit.refunded', 'deposit_transactions', v_id::text, null,
    jsonb_build_object('lease_id', p_lease_id, 'amount_centavos', p_amount_centavos, 'method', p_method), v_note
  );
  return v_id;
end
$$;

revoke all on function rentals.refund_deposit(uuid, bigint, text, text, text) from public, anon;
grant execute on function rentals.refund_deposit(uuid, bigint, text, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 19: ending a lease needs its completed move-out checklist. With that
-- in place, the stand-in of earlier steps (not before the last day) is gone:
-- the checklist is the gate, and future unpaid charges are voided as before.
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
  -- Rule 19
  if not exists (
    select 1 from rentals.inspections i where i.lease_id = p_lease_id and i.kind = 'move_out' and i.status = 'completed'
  ) then
    raise exception 'A lease is ended after its move-out checklist is completed. Complete the checklist first.' using errcode = 'P0001';
  end if;
  -- Rule 23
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
-- Rule 49: check-in opens the move-in checklist. Both answers now carry its id.
-- ---------------------------------------------------------------------------

create or replace function rentals.check_in_lookup(p_code text)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_row rentals.reservations%rowtype := rentals.booking_for_check_in(p_code);
  v_lease rentals.leases%rowtype;
  v_problem text := rentals.check_in_problem(v_row.id);
begin
  select * into v_lease from rentals.leases l where l.reservation_id = v_row.id and l.status = 'active';
  return jsonb_build_object(
    'booking_code', v_row.booking_code,
    'place', rentals.place_name(v_row.unit_id, v_row.bed_id),
    'name', coalesce(
      (select nullif(t.legal_name, '') from rentals.tenants t where t.id = v_lease.tenant_id),
      (select nullif(p.full_name, '') from rentals.profiles p where p.id = v_row.applicant_id),
      ''
    ),
    'status', v_row.status,
    'move_in', coalesce(v_lease.start_date, v_row.desired_move_in),
    'checked_in_at', v_row.checked_in_at,
    'ready', v_problem is null,
    'problem', v_problem,
    'inspection_id', (select i.id from rentals.inspections i where i.lease_id = v_lease.id and i.kind = 'move_in')
  );
end
$$;

revoke all on function rentals.check_in_lookup(text) from public, anon;
grant execute on function rentals.check_in_lookup(text) to authenticated;

create or replace function rentals.check_in(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.reservations%rowtype := rentals.booking_for_check_in(p_code);
  v_problem text;
  v_lease uuid;
  v_inspection uuid;
begin
  -- Locked, so two people checking the same booking in wait for each other.
  select * into v_row from rentals.reservations r where r.id = v_row.id for update;
  v_problem := rentals.check_in_problem(v_row.id);
  if v_problem is not null then
    raise exception '%', v_problem using errcode = 'P0001';
  end if;
  update rentals.reservations r
  set checked_in_at = now(), checked_in_by = (select auth.uid())
  where r.id = v_row.id;
  insert into rentals.booking_events (reservation_id, event, actor_id, note)
  values (v_row.id, 'checked_in', (select auth.uid()), '');
  perform rentals.audit_write('reservation.checked_in', 'reservations', v_row.id::text, null, jsonb_build_object('checked_in_at', now()));
  -- The move-in checklist exists from activation (rule 14); a lease activated before step 15 gets it here.
  select l.id into v_lease from rentals.leases l where l.reservation_id = v_row.id and l.status = 'active';
  v_inspection := rentals.inspection_create(v_lease, 'move_in');
  return jsonb_build_object(
    'reservation_id', v_row.id, 'applicant_id', v_row.applicant_id,
    'place', rentals.place_name(v_row.unit_id, v_row.bed_id), 'booking_code', v_row.booking_code,
    'inspection_id', v_inspection
  );
end
$$;

revoke all on function rentals.check_in(text) from public, anon;
grant execute on function rentals.check_in(text) to authenticated;

-- ---------------------------------------------------------------------------
-- Row Level Security
-- ---------------------------------------------------------------------------

-- A tenant reads the completed checklists of their own leases.
create or replace function rentals.is_own_inspection(p_inspection_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from rentals.inspections i
    join rentals.leases l on l.id = i.lease_id
    where i.id = p_inspection_id and i.status = 'completed' and l.tenant_id = (select rentals.my_tenant_id())
  )
$$;

revoke all on function rentals.is_own_inspection(uuid) from public, anon;
grant execute on function rentals.is_own_inspection(uuid) to authenticated, app_rentals;

-- Office staff and the property's caretakers read a checklist in any state.
create or replace function rentals.inspection_workable(p_inspection_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from rentals.inspections i where i.id = p_inspection_id and rentals.can_work_on(i.property_id)
  )
$$;

revoke all on function rentals.inspection_workable(uuid) from public, anon;
grant execute on function rentals.inspection_workable(uuid) to authenticated, app_rentals;

alter table rentals.inspections enable row level security;
revoke all on rentals.inspections from public, anon, authenticated;
grant select on rentals.inspections to authenticated;
grant select, insert, update, delete on rentals.inspections to app_rentals;

drop policy if exists inspections_select_office on rentals.inspections;
create policy inspections_select_office on rentals.inspections
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists inspections_select_caretaker on rentals.inspections;
create policy inspections_select_caretaker on rentals.inspections
  for select to authenticated
  using (rentals.is_assigned_to(property_id));

drop policy if exists inspections_select_own on rentals.inspections;
create policy inspections_select_own on rentals.inspections
  for select to authenticated
  using (status = 'completed' and rentals.is_own_inspection(id));

alter table rentals.inspection_items enable row level security;
revoke all on rentals.inspection_items from public, anon, authenticated;
grant select on rentals.inspection_items to authenticated;
grant select, insert, update, delete on rentals.inspection_items to app_rentals;

drop policy if exists inspection_items_select_work on rentals.inspection_items;
create policy inspection_items_select_work on rentals.inspection_items
  for select to authenticated
  using (rentals.inspection_workable(inspection_id));

drop policy if exists inspection_items_select_own on rentals.inspection_items;
create policy inspection_items_select_own on rentals.inspection_items
  for select to authenticated
  using (rentals.is_own_inspection(inspection_id));

alter table rentals.deposit_transactions enable row level security;
revoke all on rentals.deposit_transactions from public, anon, authenticated;
grant select on rentals.deposit_transactions to authenticated;
grant select, insert on rentals.deposit_transactions to app_rentals;

drop policy if exists deposit_transactions_select_office on rentals.deposit_transactions;
create policy deposit_transactions_select_office on rentals.deposit_transactions
  for select to authenticated
  using ((select rentals.is_staff()));

drop policy if exists deposit_transactions_select_own on rentals.deposit_transactions;
create policy deposit_transactions_select_own on rentals.deposit_transactions
  for select to authenticated
  using (exists (
    select 1 from rentals.leases l where l.id = deposit_transactions.lease_id and l.tenant_id = (select rentals.my_tenant_id())
  ));

-- ---------------------------------------------------------------------------
-- Rule 27: checklist photos join the files a linked person may open (see
-- 0018 and supabase/owner-sql/private_file_links.sql): the property's
-- caretakers, and the tenant once the checklist is completed.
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
$$;

revoke all on function rentals.private_file_readable(text) from public, anon;
grant execute on function rentals.private_file_readable(text) to authenticated, app_rentals;
