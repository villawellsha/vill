-- Triple R Rentals · build step 17 · expenses, operations dashboard, reports.
-- SPEC §3 (expenses), §5.8 (rules 72 to 74), §6.3 (dashboard, reports).
--
--   rule 72  resolving a ticket with a cost creates exactly one `repairs`
--            expense linked to it; changing the ticket's cost updates that
--            expense and never makes a second one
--   rule 73  an expense has a date, a property (or none, for overhead), a
--            category, an amount and an optional receipt file
--   rule 74  an expense is corrected by voiding it and entering a new one;
--            voids and edits are written to audit_log
--
-- Who does what (SPEC §3, §4):
--   office staff   record expenses, change the note or receipt of one, read
--                  them, run the reports
--   admin          all of that, and voids
--   payroll cost   (category `payroll`) is HR data: it is recorded and read
--                  only by the admin and by a person whose hr_role is
--                  `payroll`. Office staff, caretakers, employees and tenants
--                  are refused, by the row policy below.
--
-- Choices made where the spec is silent (listed in the build report):
--   * A payroll expense carries no receipt file: every file in the private
--     bucket is readable by office staff (0007), and payroll papers are not
--     for them.
--   * The amount, date, category and property of an expense never change by
--     hand (rule 74: void and enter a new one). Only the note and the receipt
--     can be changed, and that is audited.
--   * The expense of a ticket follows the ticket: it is not voided by hand.
--     Setting the ticket's cost to 0 voids it; a new cost brings the same row
--     back. Its date is the Manila day the ticket was resolved.
--   * "This week" on the dashboard is today and the next six days, Manila
--     time. A lease is "expiring" when it ends within 30 days, a hold when it
--     lapses within 48 hours.
--   * The occupancy report shows the status of each place today. Occupancy
--     over a period needs the daily snapshot of rule 71, which is step 22.

create table if not exists rentals.expenses (
  id uuid primary key default gen_random_uuid(),
  expense_date date not null,
  -- Null for overhead (rule 73).
  property_id uuid references rentals.properties (id) on delete restrict,
  category text not null
    constraint expenses_category_check
    check (category in ('repairs', 'utilities', 'payroll', 'taxes', 'insurance', 'supplies', 'other')),
  amount_centavos bigint not null constraint expenses_amount_check check (amount_centavos > 0 and amount_centavos <= 100000000000),
  description text not null default '' constraint expenses_description_length check (char_length(description) <= 500),
  receipt_path text
    constraint expenses_receipt_path_check
    check (receipt_path ~ '^[0-9a-f-]{36}/expenses/[0-9a-f-]{36}\.(jpg|png|webp|pdf)$'),
  -- Rule 72: the ticket this cost came from. One expense per ticket, ever.
  ticket_id uuid references rentals.maintenance_tickets (id) on delete restrict,
  status text not null default 'active' constraint expenses_status_check check (status in ('active', 'void')),
  voided_at timestamptz,
  voided_by uuid,
  void_reason text not null default '' constraint expenses_void_reason_length check (char_length(void_reason) <= 300),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint expenses_ticket_unique unique (ticket_id),
  constraint expenses_ticket_is_repairs check (ticket_id is null or category = 'repairs'),
  constraint expenses_payroll_no_receipt check (category <> 'payroll' or receipt_path is null),
  constraint expenses_void_check check ((status = 'void') = (voided_at is not null))
);

create index if not exists expenses_date_idx on rentals.expenses (expense_date);
create index if not exists expenses_property_idx on rentals.expenses (property_id, expense_date);

drop trigger if exists expenses_touch on rentals.expenses;
create trigger expenses_touch
  before update on rentals.expenses
  for each row execute function rentals.touch();

-- An expense changes only inside a rule, and is never deleted.
create or replace function rentals.expenses_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'An expense is not deleted. Void it instead.' using errcode = 'P0001';
  end if;
  if coalesce(current_setting('rentals.expense_rule', true), '') <> 'on' then
    raise exception 'An expense is changed only on the expenses screen.' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' and (
    new.category <> old.category or new.ticket_id is distinct from old.ticket_id
    or new.property_id is distinct from old.property_id
    or (old.ticket_id is null and (new.amount_centavos <> old.amount_centavos or new.expense_date <> old.expense_date))
  ) then
    raise exception 'To correct an expense, void it and enter a new one.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.expenses_guard() from public, anon, authenticated;

drop trigger if exists expenses_guard on rentals.expenses;
create trigger expenses_guard
  before insert or update or delete on rentals.expenses
  for each row execute function rentals.expenses_guard();

-- Who may read or record an expense of this category. Payroll cost is HR
-- data: the admin and the payroll officer only (has_hr_role is true for the admin).
create or replace function rentals.can_see_expense(p_category text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p_category = 'payroll' then coalesce((select rentals.has_hr_role('payroll')), false)
    else coalesce((select rentals.is_staff()), false)
  end
$$;

revoke all on function rentals.can_see_expense(text) from public, anon;
grant execute on function rentals.can_see_expense(text) to authenticated, app_rentals;

-- ---------------------------------------------------------------------------
-- Rule 73: record an expense.
-- ---------------------------------------------------------------------------

create or replace function rentals.record_expense(
  p_expense_date date,
  p_property_id uuid,
  p_category text,
  p_amount_centavos bigint,
  p_description text default '',
  p_receipt_path text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_description text := btrim(coalesce(p_description, ''));
  v_id uuid;
begin
  if v_uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if p_category is null or p_category not in ('repairs', 'utilities', 'payroll', 'taxes', 'insurance', 'supplies', 'other') then
    raise exception 'Choose the kind of expense.' using errcode = '22023';
  end if;
  if not rentals.can_see_expense(p_category) then
    if p_category = 'payroll' then
      raise exception 'Payroll cost is entered by the admin or the payroll officer.' using errcode = '42501';
    end if;
    raise exception 'Only office staff record expenses.' using errcode = '42501';
  end if;
  if p_expense_date is null or p_expense_date > rentals.manila_today() then
    raise exception 'Enter the date of the expense. It cannot be in the future.' using errcode = 'P0001';
  end if;
  if p_amount_centavos is null or p_amount_centavos <= 0 or p_amount_centavos > 100000000000 then
    raise exception 'Enter the amount.' using errcode = 'P0001';
  end if;
  if char_length(v_description) > 500 then
    raise exception 'Keep the note to 500 characters or fewer.' using errcode = 'P0001';
  end if;
  if p_property_id is not null and not exists (select 1 from rentals.properties p where p.id = p_property_id) then
    raise exception 'That property was not found.' using errcode = 'P0002';
  end if;
  if p_receipt_path is not null then
    if p_category = 'payroll' then
      raise exception 'A payroll expense takes no receipt file here.' using errcode = 'P0001';
    end if;
    if left(p_receipt_path, 36) <> v_uid::text then
      raise exception 'Upload the receipt again.' using errcode = 'P0001';
    end if;
  end if;
  perform set_config('rentals.expense_rule', 'on', true);
  insert into rentals.expenses (expense_date, property_id, category, amount_centavos, description, receipt_path, created_by)
  values (p_expense_date, p_property_id, p_category, p_amount_centavos, v_description, p_receipt_path, v_uid)
  returning id into v_id;
  perform set_config('rentals.expense_rule', '', true);
  return v_id;
end
$$;

-- Rule 74: the only edit by hand is the note and the receipt, and it is audited.
create or replace function rentals.edit_expense(p_expense_id uuid, p_description text, p_receipt_path text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_row rentals.expenses%rowtype;
  v_description text := btrim(coalesce(p_description, ''));
begin
  if v_uid is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into v_row from rentals.expenses e where e.id = p_expense_id for update;
  -- A person who may not see the row is told the same as when it does not exist.
  if not found or not rentals.can_see_expense(v_row.category) then
    if not (select rentals.is_staff()) and not (select rentals.has_hr_role('payroll')) then
      raise exception 'Only office staff change expenses.' using errcode = '42501';
    end if;
    raise exception 'That expense was not found.' using errcode = 'P0002';
  end if;
  if v_row.status = 'void' then
    raise exception 'This expense is void.' using errcode = 'P0001';
  end if;
  if char_length(v_description) > 500 then
    raise exception 'Keep the note to 500 characters or fewer.' using errcode = 'P0001';
  end if;
  if p_receipt_path is not null and p_receipt_path is distinct from v_row.receipt_path then
    if v_row.category = 'payroll' then
      raise exception 'A payroll expense takes no receipt file here.' using errcode = 'P0001';
    end if;
    if left(p_receipt_path, 36) <> v_uid::text then
      raise exception 'Upload the receipt again.' using errcode = 'P0001';
    end if;
  end if;
  if v_description = v_row.description and coalesce(p_receipt_path, v_row.receipt_path) is not distinct from v_row.receipt_path then
    return;
  end if;
  perform set_config('rentals.expense_rule', 'on', true);
  update rentals.expenses e
  set description = v_description, receipt_path = coalesce(p_receipt_path, e.receipt_path)
  where e.id = p_expense_id;
  perform set_config('rentals.expense_rule', '', true);
  perform rentals.audit_write(
    'expense.edited', 'expenses', p_expense_id::text,
    jsonb_build_object('description', v_row.description, 'receipt_path', v_row.receipt_path),
    jsonb_build_object('description', v_description, 'receipt_path', coalesce(p_receipt_path, v_row.receipt_path))
  );
end
$$;

-- Rule 74: a void, by the admin, with a reason.
create or replace function rentals.void_expense(p_expense_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.expenses%rowtype;
  v_reason text := btrim(coalesce(p_reason, ''));
begin
  if (select auth.uid()) is null or not (select rentals.is_admin()) then
    raise exception 'Only the admin voids an expense.' using errcode = '42501';
  end if;
  select * into v_row from rentals.expenses e where e.id = p_expense_id for update;
  if not found then
    raise exception 'That expense was not found.' using errcode = 'P0002';
  end if;
  if v_row.status = 'void' then
    raise exception 'This expense is already void.' using errcode = 'P0001';
  end if;
  if v_row.ticket_id is not null then
    raise exception 'This is the cost of a maintenance ticket. Change the cost on the ticket instead.' using errcode = 'P0001';
  end if;
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'Say why this expense is voided, in 3 to 300 characters.' using errcode = 'P0001';
  end if;
  perform set_config('rentals.expense_rule', 'on', true);
  update rentals.expenses e
  set status = 'void', voided_at = now(), voided_by = (select auth.uid()), void_reason = v_reason
  where e.id = p_expense_id;
  perform set_config('rentals.expense_rule', '', true);
  perform rentals.audit_write(
    'expense.voided', 'expenses', p_expense_id::text,
    jsonb_build_object('status', 'active', 'category', v_row.category, 'amount_centavos', v_row.amount_centavos, 'expense_date', v_row.expense_date),
    jsonb_build_object('status', 'void'),
    v_reason
  );
end
$$;

revoke all on function rentals.record_expense(date, uuid, text, bigint, text, text) from public, anon;
revoke all on function rentals.edit_expense(uuid, text, text) from public, anon;
revoke all on function rentals.void_expense(uuid, text) from public, anon;
grant execute on function rentals.record_expense(date, uuid, text, bigint, text, text) to authenticated;
grant execute on function rentals.edit_expense(uuid, text, text) to authenticated;
grant execute on function rentals.void_expense(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 72: the cost of a resolved ticket is one `repairs` expense.
-- ---------------------------------------------------------------------------

create or replace function rentals.ticket_expense_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.expenses%rowtype;
  v_cost bigint := coalesce(new.cost_centavos, 0);
  v_date date := (coalesce(new.closed_at, now()) at time zone 'Asia/Manila')::date;
begin
  if new.status <> 'resolved' then
    return null;
  end if;
  select * into v_row from rentals.expenses e where e.ticket_id = new.id for update;
  if not found then
    if v_cost > 0 then
      perform set_config('rentals.expense_rule', 'on', true);
      insert into rentals.expenses (expense_date, property_id, category, amount_centavos, description, ticket_id, created_by)
      values (v_date, new.property_id, 'repairs', v_cost, left('Ticket #' || new.number || ': ' || new.title, 500), new.id, (select auth.uid()));
      perform set_config('rentals.expense_rule', '', true);
    end if;
    return null;
  end if;
  if v_cost > 0 and (v_row.status = 'void' or v_row.amount_centavos <> v_cost) then
    perform set_config('rentals.expense_rule', 'on', true);
    update rentals.expenses e
    set amount_centavos = v_cost, status = 'active', voided_at = null, voided_by = null, void_reason = ''
    where e.id = v_row.id;
    perform set_config('rentals.expense_rule', '', true);
    perform rentals.audit_write(
      'expense.edited', 'expenses', v_row.id::text,
      jsonb_build_object('status', v_row.status, 'amount_centavos', v_row.amount_centavos),
      jsonb_build_object('status', 'active', 'amount_centavos', v_cost),
      'The cost of the ticket changed.'
    );
  elsif v_cost = 0 and v_row.status = 'active' then
    perform set_config('rentals.expense_rule', 'on', true);
    update rentals.expenses e
    set status = 'void', voided_at = now(), voided_by = (select auth.uid()), void_reason = 'The ticket has no cost now.'
    where e.id = v_row.id;
    perform set_config('rentals.expense_rule', '', true);
    perform rentals.audit_write(
      'expense.voided', 'expenses', v_row.id::text,
      jsonb_build_object('status', 'active', 'amount_centavos', v_row.amount_centavos),
      jsonb_build_object('status', 'void'),
      'The ticket has no cost now.'
    );
  end if;
  return null;
end
$$;

revoke all on function rentals.ticket_expense_sync() from public, anon, authenticated;

drop trigger if exists maintenance_tickets_expense on rentals.maintenance_tickets;
create trigger maintenance_tickets_expense
  after insert or update of status, cost_centavos on rentals.maintenance_tickets
  for each row execute function rentals.ticket_expense_sync();

-- Tickets resolved with a cost before this step get their expense now. Runs
-- again harmlessly: a ticket that has its expense is skipped.
do $$
begin
  perform set_config('rentals.expense_rule', 'on', true);
  insert into rentals.expenses (expense_date, property_id, category, amount_centavos, description, ticket_id, created_by)
  select (t.closed_at at time zone 'Asia/Manila')::date, t.property_id, 'repairs', t.cost_centavos,
         left('Ticket #' || t.number || ': ' || t.title, 500), t.id, t.closed_by
  from rentals.maintenance_tickets t
  where t.status = 'resolved' and t.cost_centavos > 0
    and not exists (select 1 from rentals.expenses e where e.ticket_id = t.id);
  perform set_config('rentals.expense_rule', '', true);
end
$$;

-- ---------------------------------------------------------------------------
-- Row policies. Reads only; every write goes through the functions above.
-- ---------------------------------------------------------------------------

alter table rentals.expenses enable row level security;
revoke all on rentals.expenses from public, anon, authenticated;
grant select on rentals.expenses to authenticated;
grant select, insert, update on rentals.expenses to app_rentals;

drop policy if exists expenses_select_allowed on rentals.expenses;
create policy expenses_select_allowed on rentals.expenses
  for select to authenticated
  using (rentals.can_see_expense(category));

-- ---------------------------------------------------------------------------
-- Reports (SPEC §6.3). Each is one function, called by one function in
-- lib/kpi/ (rule 70). They run with the caller's own rights, so the row
-- policies still apply, and they refuse anyone who is not office staff.
-- ---------------------------------------------------------------------------

create or replace function rentals.report_guard()
returns void
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select rentals.is_staff()) then
    raise exception 'Reports are for office staff.' using errcode = '42501';
  end if;
end
$$;

-- Every place that can be rented: a unit rented whole, or a bed.
create or replace function rentals.report_places()
returns table (unit_id uuid, bed_id uuid, property_id uuid, property text, place text, status text)
language sql
stable
security invoker
set search_path = ''
as $$
  select u.id, null::uuid, u.property_id, p.name, u.name, u.status
  from rentals.units u
  join rentals.properties p on p.id = u.property_id
  where u.rent_mode = 'whole'
  union all
  select null::uuid, b.id, u.property_id, p.name, u.name || ' · ' || b.label, b.status
  from rentals.beds b
  join rentals.units u on u.id = b.unit_id
  join rentals.properties p on p.id = u.property_id
$$;

-- Rent roll: every active lease, what it pays, what is held and what is due now.
create or replace function rentals.report_rent_roll(p_property_id uuid default null)
returns table (
  property text, place text, tenant text, lease_start date, lease_end date,
  monthly_rent_centavos bigint, due_day integer, deposit_held_centavos bigint, balance_due_centavos bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform rentals.report_guard();
  return query
  select pl.property, pl.place, coalesce(t.legal_name, ''), l.start_date, l.end_date,
         l.monthly_rent_centavos, l.due_day,
         coalesce((
           select sum(case when d.type = 'received' then d.amount_centavos else -d.amount_centavos end)
           from rentals.deposit_transactions d where d.lease_id = l.id
         ), 0)::bigint,
         coalesce((
           select sum(c.amount_centavos - c.paid_centavos)
           from rentals.charges c
           where c.lease_id = l.id and c.status in ('unpaid', 'partial') and c.due_date <= rentals.manila_today()
         ), 0)::bigint
  from rentals.leases l
  join rentals.report_places() pl on pl.unit_id = l.unit_id or pl.bed_id = l.bed_id
  left join rentals.tenants t on t.id = l.tenant_id
  where l.status = 'active' and (p_property_id is null or pl.property_id = p_property_id)
  order by pl.property, pl.place;
end
$$;

-- Collections: money received in a period. A charge paid out of a security
-- deposit is not new money, so the `deposit` method is left out.
create or replace function rentals.report_collections(p_from date, p_to date, p_property_id uuid default null)
returns table (
  paid_on date, property text, place text, tenant text, method text, reference text,
  amount_centavos bigint, refunded_centavos bigint, net_centavos bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform rentals.report_guard();
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Choose the first and last day of the period.' using errcode = '22023';
  end if;
  return query
  select x.day, pl.property, pl.place, coalesce(t.legal_name, ''), x.method, x.reference,
         x.amount_centavos, x.refunded_centavos, x.amount_centavos - x.refunded_centavos
  from (
    select pay.*, coalesce(pay.paid_on, (pay.created_at at time zone 'Asia/Manila')::date) as day,
           coalesce(l.unit_id, r.unit_id) as place_unit, coalesce(l.bed_id, r.bed_id) as place_bed, l.tenant_id
    from rentals.payments pay
    left join rentals.leases l on l.id = pay.lease_id
    left join rentals.reservations r on r.id = pay.reservation_id and pay.lease_id is null
    where pay.status = 'confirmed' and pay.method <> 'deposit'
  ) x
  join rentals.report_places() pl on pl.unit_id = x.place_unit or pl.bed_id = x.place_bed
  left join rentals.tenants t on t.id = x.tenant_id
  where x.day between p_from and p_to and (p_property_id is null or pl.property_id = p_property_id)
  order by x.day, pl.property, pl.place, x.created_at;
end
$$;

-- Arrears aging: what is past due on each lease, by how long.
create or replace function rentals.report_arrears(p_property_id uuid default null)
returns table (
  property text, place text, tenant text, lease_status text, oldest_due_date date,
  days_1_30_centavos bigint, days_31_60_centavos bigint, days_61_90_centavos bigint, over_90_centavos bigint,
  total_centavos bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_today date := rentals.manila_today();
begin
  perform rentals.report_guard();
  return query
  select pl.property, pl.place, coalesce(t.legal_name, ''), l.status, min(c.due_date),
         coalesce(sum(c.amount_centavos - c.paid_centavos) filter (where v_today - c.due_date between 1 and 30), 0)::bigint,
         coalesce(sum(c.amount_centavos - c.paid_centavos) filter (where v_today - c.due_date between 31 and 60), 0)::bigint,
         coalesce(sum(c.amount_centavos - c.paid_centavos) filter (where v_today - c.due_date between 61 and 90), 0)::bigint,
         coalesce(sum(c.amount_centavos - c.paid_centavos) filter (where v_today - c.due_date > 90), 0)::bigint,
         sum(c.amount_centavos - c.paid_centavos)::bigint
  from rentals.charges c
  join rentals.leases l on l.id = c.lease_id
  join rentals.report_places() pl on pl.unit_id = l.unit_id or pl.bed_id = l.bed_id
  left join rentals.tenants t on t.id = l.tenant_id
  where c.status in ('unpaid', 'partial') and c.due_date < v_today
    and (p_property_id is null or pl.property_id = p_property_id)
  group by l.id, pl.property, pl.place, t.legal_name, l.status
  order by sum(c.amount_centavos - c.paid_centavos) desc, pl.property, pl.place;
end
$$;

-- Deposit liability: what is held of each security deposit (rule 22).
create or replace function rentals.report_deposit_liability(p_property_id uuid default null)
returns table (
  property text, place text, tenant text, lease_status text,
  received_centavos bigint, deducted_centavos bigint, refunded_centavos bigint, held_centavos bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform rentals.report_guard();
  return query
  select pl.property, pl.place, coalesce(t.legal_name, ''), l.status,
         coalesce(sum(d.amount_centavos) filter (where d.type = 'received'), 0)::bigint,
         coalesce(sum(d.amount_centavos) filter (where d.type = 'deduction'), 0)::bigint,
         coalesce(sum(d.amount_centavos) filter (where d.type = 'refund'), 0)::bigint,
         sum(case when d.type = 'received' then d.amount_centavos else -d.amount_centavos end)::bigint
  from rentals.deposit_transactions d
  join rentals.leases l on l.id = d.lease_id
  join rentals.report_places() pl on pl.unit_id = l.unit_id or pl.bed_id = l.bed_id
  left join rentals.tenants t on t.id = l.tenant_id
  where p_property_id is null or pl.property_id = p_property_id
  group by l.id, pl.property, pl.place, t.legal_name, l.status
  order by pl.property, pl.place;
end
$$;

-- Occupancy today, per property. A place counts when it is offered at all
-- (not draft, not inactive); it is occupied while a lease is active on it.
create or replace function rentals.report_occupancy(p_property_id uuid default null)
returns table (
  property text, places integer, occupied integer, reserved integer, available integer,
  maintenance integer, not_offered integer, occupancy_percent numeric
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform rentals.report_guard();
  return query
  select pl.property,
         (count(*) filter (where pl.status not in ('draft', 'inactive')))::integer,
         (count(*) filter (where pl.status in ('occupied', 'notice')))::integer,
         (count(*) filter (where pl.status = 'reserved'))::integer,
         (count(*) filter (where pl.status = 'available'))::integer,
         (count(*) filter (where pl.status = 'maintenance'))::integer,
         (count(*) filter (where pl.status in ('draft', 'inactive')))::integer,
         case when count(*) filter (where pl.status not in ('draft', 'inactive')) = 0 then null
              else round(100.0 * count(*) filter (where pl.status in ('occupied', 'notice'))
                         / count(*) filter (where pl.status not in ('draft', 'inactive')), 1) end
  from rentals.report_places() pl
  where p_property_id is null or pl.property_id = p_property_id
  group by pl.property_id, pl.property
  order by pl.property;
end
$$;

-- Expenses in a period. Void ones are left out. Payroll rows reach only the
-- people the row policy lets read them.
create or replace function rentals.report_expenses(p_from date, p_to date, p_property_id uuid default null)
returns table (
  expense_date date, property text, category text, description text, ticket_number bigint, amount_centavos bigint
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform rentals.report_guard();
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Choose the first and last day of the period.' using errcode = '22023';
  end if;
  return query
  select e.expense_date, coalesce(p.name, 'Overhead'), e.category, e.description, t.number, e.amount_centavos
  from rentals.expenses e
  left join rentals.properties p on p.id = e.property_id
  left join rentals.maintenance_tickets t on t.id = e.ticket_id
  where e.status = 'active' and e.expense_date between p_from and p_to
    and (p_property_id is null or e.property_id = p_property_id)
  order by e.expense_date, e.created_at;
end
$$;

revoke all on function rentals.report_guard() from public, anon;
revoke all on function rentals.report_places() from public, anon;
revoke all on function rentals.report_rent_roll(uuid) from public, anon;
revoke all on function rentals.report_collections(date, date, uuid) from public, anon;
revoke all on function rentals.report_arrears(uuid) from public, anon;
revoke all on function rentals.report_deposit_liability(uuid) from public, anon;
revoke all on function rentals.report_occupancy(uuid) from public, anon;
revoke all on function rentals.report_expenses(date, date, uuid) from public, anon;
grant execute on function rentals.report_guard() to authenticated;
grant execute on function rentals.report_places() to authenticated;
grant execute on function rentals.report_rent_roll(uuid) to authenticated;
grant execute on function rentals.report_collections(date, date, uuid) to authenticated;
grant execute on function rentals.report_arrears(uuid) to authenticated;
grant execute on function rentals.report_deposit_liability(uuid) to authenticated;
grant execute on function rentals.report_occupancy(uuid) to authenticated;
grant execute on function rentals.report_expenses(date, date, uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Operations dashboard (SPEC §6.3). One answer for the whole screen. Office
-- staff see every property and the money cards; a caretaker sees the places,
-- arrivals, move-outs and tickets of their own properties and no money.
-- Nobody's name is in it.
-- ---------------------------------------------------------------------------

create or replace function rentals.operations_dashboard()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_staff boolean := coalesce((select rentals.is_staff()), false);
  v_today date := rentals.manila_today();
  v_week_end date := rentals.manila_today() + 6;
  v_result jsonb;
begin
  if v_uid is null or not (v_staff or exists (select 1 from rentals.profiles p where p.id = v_uid and p.role = 'caretaker')) then
    raise exception 'The operations dashboard is for the back office.' using errcode = '42501';
  end if;

  with places as (
    select u.id as unit_id, null::uuid as bed_id, u.property_id, pr.name as property, u.name as place, u.status
    from rentals.units u join rentals.properties pr on pr.id = u.property_id
    where u.rent_mode = 'whole' and rentals.can_work_on(u.property_id)
    union all
    select null::uuid, b.id, u.property_id, pr.name, u.name || ' · ' || b.label, b.status
    from rentals.beds b join rentals.units u on u.id = b.unit_id join rentals.properties pr on pr.id = u.property_id
    where rentals.can_work_on(u.property_id)
  ),
  arrivals as (
    select l.start_date as day, pl.property, pl.place, 'lease' as kind
    from rentals.leases l join places pl on pl.unit_id = l.unit_id or pl.bed_id = l.bed_id
    where l.status in ('draft', 'active') and l.start_date between v_today and v_week_end
    union all
    select r.desired_move_in, pl.property, pl.place, 'hold'
    from rentals.reservations r join places pl on pl.unit_id = r.unit_id or pl.bed_id = r.bed_id
    where r.status = 'active' and r.desired_move_in between v_today and v_week_end
  ),
  move_outs as (
    select l.end_date as day, pl.property, pl.place
    from rentals.leases l join places pl on pl.unit_id = l.unit_id or pl.bed_id = l.bed_id
    where l.status = 'active' and l.end_date between v_today and v_week_end
  ),
  tickets as (
    select t.is_blocking from rentals.maintenance_tickets t
    where t.status in ('open', 'in_progress') and rentals.can_work_on(t.property_id)
  )
  select jsonb_build_object(
    'today', v_today,
    'week_end', v_week_end,
    'money', v_staff,
    'places', coalesce((select jsonb_object_agg(s.status, s.n) from (select status, count(*) as n from places group by status) s), '{}'::jsonb),
    'arrivals', coalesce((select jsonb_agg(jsonb_build_object('day', a.day, 'property', a.property, 'place', a.place, 'kind', a.kind) order by a.day, a.property, a.place)
                          from (select * from arrivals order by day, property, place limit 50) a), '[]'::jsonb),
    'arrivals_count', (select count(*) from arrivals),
    'move_outs', coalesce((select jsonb_agg(jsonb_build_object('day', m.day, 'property', m.property, 'place', m.place) order by m.day, m.property, m.place)
                           from (select * from move_outs order by day, property, place limit 50) m), '[]'::jsonb),
    'move_outs_count', (select count(*) from move_outs),
    'open_tickets', (select count(*) from tickets),
    'blocking_tickets', (select count(*) from tickets where is_blocking),
    'expiring_leases', (
      select count(*) from rentals.leases l join places pl on pl.unit_id = l.unit_id or pl.bed_id = l.bed_id
      where l.status = 'active' and l.end_date between v_today and v_today + 30
    ),
    'expiring_holds', (
      select count(*) from rentals.reservations r join places pl on pl.unit_id = r.unit_id or pl.bed_id = r.bed_id
      where r.status = 'active' and r.hold_until is not null and r.hold_until <= now() + interval '48 hours'
    )
  ) into v_result;

  if v_staff then
    v_result := v_result || jsonb_build_object(
      'due_this_week_count', (select count(*) from rentals.charges c where c.status in ('unpaid', 'partial') and c.due_date between v_today and v_week_end),
      'due_this_week_centavos', (select coalesce(sum(c.amount_centavos - c.paid_centavos), 0) from rentals.charges c where c.status in ('unpaid', 'partial') and c.due_date between v_today and v_week_end),
      'overdue_count', (select count(*) from rentals.charges c where c.status in ('unpaid', 'partial') and c.due_date < v_today),
      'overdue_centavos', (select coalesce(sum(c.amount_centavos - c.paid_centavos), 0) from rentals.charges c where c.status in ('unpaid', 'partial') and c.due_date < v_today),
      'proofs_to_review', (select count(*) from rentals.payments p where p.status = 'pending_review')
    );
  end if;
  return v_result;
end
$$;

revoke all on function rentals.operations_dashboard() from public, anon;
grant execute on function rentals.operations_dashboard() to authenticated;
