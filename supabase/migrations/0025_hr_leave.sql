-- Triple R Rentals · build step 20 · leave types, balances, requests, ledger.
-- SPEC §5.7 (rules 63 to 65), §6.4, §6.5, §8.3.
--
--   rule 63  each leave type has a yearly allowance, whether it is paid, and
--            whether it carries over
--   rule 64  a leave request names a type and dates; a supervisor or HR
--            approves or declines it; it cannot overlap another approved
--            leave, and it cannot exceed the balance for a paid type
--   rule 65  leave balances change only through leave_ledger rows: a grant,
--            a use, a reversal, a carry-over
--
-- Who reads what (enforced here):
--   leave_balances, leave_requests, leave_ledger
--       hr, payroll, admin: everyone's. A supervisor: their own and their
--       team's. An employee: their own. Nobody else.
--   leave_types   anyone with an employee record or an HR role
-- Every write goes through a function below.
--
-- Decisions where the SPEC is silent:
--   * Leave is counted in whole days. A request covers the dates in its range
--     on which the employee is scheduled to work; those dates are copied onto
--     the request (`leave_dates`) when it is filed, so a later schedule change
--     does not change how many days the leave costs. A range with no
--     scheduled date is refused.
--   * A request stays inside one calendar year, so it draws on one balance.
--   * A balance is per employee, per type, per year. The yearly allowance is
--     granted in full by "open the year" (once per employee, type and year,
--     however often it is run); it is not pro-rated for a mid-year hire. HR
--     corrects a balance with a manual grant or a manual reversal, each with
--     a note.
--   * Carry-over: for a type that carries over, opening year Y adds what was
--     left of year Y-1 to year Y, once. A type that does not carry over starts
--     from the allowance alone.
--   * An unpaid type is not held to a balance (rule 64 names paid types only);
--     its use is still written to the ledger, so its balance may be negative.
--   * Approving writes the `use` row. Cancelling an approved leave (by someone
--     who could have approved it) writes a `reversal`. The employee can cancel
--     their own request while it is still waiting.
--   * A new request may not overlap the employee's own waiting or approved
--     leave. Nobody but the admin decides their own (as in step 19).
--   * On an approved leave date the day is "on leave", not absent.

-- ---------------------------------------------------------------------------
-- Rule 63: leave types
-- ---------------------------------------------------------------------------

create table if not exists rentals.leave_types (
  id uuid primary key default gen_random_uuid(),
  name text not null constraint leave_types_name_check check (char_length(btrim(name)) between 2 and 80),
  yearly_allowance_days integer not null constraint leave_types_allowance_check check (yearly_allowance_days between 0 and 366),
  is_paid boolean not null,
  carries_over boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists leave_types_name_unique on rentals.leave_types (lower(btrim(name)));

drop trigger if exists leave_types_touch on rentals.leave_types;
create trigger leave_types_touch
  before update on rentals.leave_types
  for each row execute function rentals.touch();

create or replace function rentals.save_leave_type(p_id uuid, p_name text, p_yearly_allowance_days integer, p_is_paid boolean, p_carries_over boolean, p_active boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid;
begin
  if (select auth.uid()) is null or not (select rentals.has_hr_role('hr')) then
    raise exception 'Only HR sets leave types.' using errcode = '42501';
  end if;
  if char_length(v_name) < 2 or char_length(v_name) > 80 then
    raise exception 'Give the leave type a name of 2 to 80 characters.' using errcode = 'P0001';
  end if;
  if p_yearly_allowance_days is null or p_yearly_allowance_days < 0 or p_yearly_allowance_days > 366 then
    raise exception 'Enter the yearly allowance in days, from 0 to 366.' using errcode = 'P0001';
  end if;
  if p_is_paid is null or p_carries_over is null then
    raise exception 'Say whether the leave is paid and whether it carries over.' using errcode = 'P0001';
  end if;
  if exists (select 1 from rentals.leave_types t where lower(btrim(t.name)) = lower(v_name) and t.id is distinct from p_id) then
    raise exception 'There is already a leave type with that name.' using errcode = 'P0001';
  end if;
  if p_id is null then
    insert into rentals.leave_types (name, yearly_allowance_days, is_paid, carries_over, active)
    values (v_name, p_yearly_allowance_days, p_is_paid, p_carries_over, coalesce(p_active, true))
    returning id into v_id;
  else
    update rentals.leave_types t
    set name = v_name, yearly_allowance_days = p_yearly_allowance_days, is_paid = p_is_paid, carries_over = p_carries_over, active = coalesce(p_active, true)
    where t.id = p_id
    returning t.id into v_id;
    if v_id is null then
      raise exception 'That leave type was not found.' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end
$$;

revoke all on function rentals.save_leave_type(uuid, text, integer, boolean, boolean, boolean) from public, anon;
grant execute on function rentals.save_leave_type(uuid, text, integer, boolean, boolean, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 64: leave requests (the table first: the ledger refers to it)
-- ---------------------------------------------------------------------------

create table if not exists rentals.leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references rentals.employees (id) on delete restrict,
  leave_type_id uuid not null references rentals.leave_types (id) on delete restrict,
  start_date date not null,
  end_date date not null,
  -- The scheduled dates inside the range, as they were when the request was filed.
  leave_dates date[] not null constraint leave_requests_dates_check check (cardinality(leave_dates) between 1 and 93),
  reason text not null default '' constraint leave_requests_reason_check check (char_length(reason) <= 500),
  status text not null default 'pending' constraint leave_requests_status_check check (status in ('pending', 'approved', 'declined', 'cancelled')),
  requested_by uuid,
  decided_by uuid,
  decided_at timestamptz,
  decision_note text not null default '' constraint leave_requests_note_length check (char_length(decision_note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint leave_requests_range_check check (end_date >= start_date and extract(year from start_date) = extract(year from end_date)),
  constraint leave_requests_decided check ((status = 'pending') = (decided_at is null))
);

create index if not exists leave_requests_employee_idx on rentals.leave_requests (employee_id, start_date);
create index if not exists leave_requests_status_idx on rentals.leave_requests (status, created_at);

drop trigger if exists leave_requests_touch on rentals.leave_requests;
create trigger leave_requests_touch
  before update on rentals.leave_requests
  for each row execute function rentals.touch();

-- No request is deleted or rewritten. Waiting → approved, declined or
-- cancelled; approved → cancelled; nothing else, on every connection.
create or replace function rentals.leave_request_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'A leave request is not deleted. It is declined or cancelled instead.' using errcode = 'P0001';
  end if;
  if new.employee_id <> old.employee_id or new.leave_type_id <> old.leave_type_id or new.start_date <> old.start_date
     or new.end_date <> old.end_date or new.leave_dates <> old.leave_dates or new.reason <> old.reason then
    raise exception 'A leave request is not rewritten. Cancel it and file another.' using errcode = 'P0001';
  end if;
  if new.status <> old.status and not (
       (old.status = 'pending' and new.status in ('approved', 'declined', 'cancelled'))
       or (old.status = 'approved' and new.status = 'cancelled')) then
    raise exception 'This leave request was already decided.' using errcode = 'P0001';
  end if;
  if new.status = old.status and old.status <> 'pending' then
    raise exception 'This leave request was already decided.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.leave_request_guard() from public, anon, authenticated;

drop trigger if exists leave_requests_guard on rentals.leave_requests;
create trigger leave_requests_guard
  before update or delete on rentals.leave_requests
  for each row execute function rentals.leave_request_guard();

-- ---------------------------------------------------------------------------
-- Rule 65: the ledger, and the balances it alone moves
-- ---------------------------------------------------------------------------

create table if not exists rentals.leave_ledger (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references rentals.employees (id) on delete restrict,
  leave_type_id uuid not null references rentals.leave_types (id) on delete restrict,
  year integer not null constraint leave_ledger_year_check check (year between 2000 and 2100),
  kind text not null constraint leave_ledger_kind_check check (kind in ('grant', 'use', 'reversal', 'carry_over')),
  -- Signed: a grant and a carry-over add, a use takes away, a reversal undoes either.
  days integer not null constraint leave_ledger_days_check check (
    days <> 0 and abs(days) <= 366
    and (kind <> 'use' or days < 0)
    and (kind not in ('grant', 'carry_over') or days > 0)),
  -- 'yearly' for the allowance of "open the year", 'manual' for an entry by HR, 'request' for a leave.
  source text not null constraint leave_ledger_source_check check (source in ('yearly', 'manual', 'request')),
  leave_request_id uuid references rentals.leave_requests (id) on delete restrict,
  note text not null default '' constraint leave_ledger_note_length check (char_length(note) <= 300),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint leave_ledger_request_check check ((source = 'request') = (leave_request_id is not null))
);

-- The yearly allowance and the carry-over are each written once.
create unique index if not exists leave_ledger_one_yearly_grant on rentals.leave_ledger (employee_id, leave_type_id, year) where kind = 'grant' and source = 'yearly';
create unique index if not exists leave_ledger_one_carry_over on rentals.leave_ledger (employee_id, leave_type_id, year) where kind = 'carry_over';
-- A leave is used once and given back at most once.
create unique index if not exists leave_ledger_one_per_request on rentals.leave_ledger (leave_request_id, kind) where leave_request_id is not null;
create index if not exists leave_ledger_employee_idx on rentals.leave_ledger (employee_id, year, created_at);

drop trigger if exists leave_ledger_append_only on rentals.leave_ledger;
create trigger leave_ledger_append_only
  before update or delete on rentals.leave_ledger
  for each row execute function rentals.refuse_change();

drop trigger if exists leave_ledger_no_truncate on rentals.leave_ledger;
create trigger leave_ledger_no_truncate
  before truncate on rentals.leave_ledger
  for each statement execute function rentals.refuse_change();

create table if not exists rentals.leave_balances (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references rentals.employees (id) on delete restrict,
  leave_type_id uuid not null references rentals.leave_types (id) on delete restrict,
  year integer not null,
  balance_days integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint leave_balances_unique unique (employee_id, leave_type_id, year)
);

drop trigger if exists leave_balances_touch on rentals.leave_balances;
create trigger leave_balances_touch
  before update on rentals.leave_balances
  for each row execute function rentals.touch();

-- A balance is the sum of its ledger rows and nothing else: a direct write is
-- refused on every connection.
create or replace function rentals.leave_balance_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('rentals.leave_ledger_rule', true), '') <> 'on' then
    raise exception 'A leave balance changes only through the leave ledger.' using errcode = 'P0001';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end
$$;

revoke all on function rentals.leave_balance_guard() from public, anon, authenticated;

drop trigger if exists leave_balances_guard on rentals.leave_balances;
create trigger leave_balances_guard
  before insert or update or delete on rentals.leave_balances
  for each row execute function rentals.leave_balance_guard();

drop trigger if exists leave_balances_no_truncate on rentals.leave_balances;
create trigger leave_balances_no_truncate
  before truncate on rentals.leave_balances
  for each statement execute function rentals.refuse_change();

create or replace function rentals.leave_ledger_apply()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform set_config('rentals.leave_ledger_rule', 'on', true);
  insert into rentals.leave_balances (employee_id, leave_type_id, year, balance_days)
  values (new.employee_id, new.leave_type_id, new.year, new.days)
  on conflict (employee_id, leave_type_id, year) do update
    set balance_days = rentals.leave_balances.balance_days + excluded.balance_days;
  perform set_config('rentals.leave_ledger_rule', 'off', true);
  return new;
end
$$;

revoke all on function rentals.leave_ledger_apply() from public, anon, authenticated;

drop trigger if exists leave_ledger_apply on rentals.leave_ledger;
create trigger leave_ledger_apply
  after insert on rentals.leave_ledger
  for each row execute function rentals.leave_ledger_apply();

-- Internal: the balance of one employee, type and year (0 when nothing was granted).
create or replace function rentals.leave_balance(p_employee_id uuid, p_leave_type_id uuid, p_year integer)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select b.balance_days from rentals.leave_balances b
    where b.employee_id = p_employee_id and b.leave_type_id = p_leave_type_id and b.year = p_year), 0)
$$;

revoke all on function rentals.leave_balance(uuid, uuid, integer) from public, anon, authenticated;

-- Opens a leave year: for every active employee and every active type, the
-- carry-over from the year before (types that carry over, when something is
-- left) and the yearly allowance. Each is written once, so running it again
-- after hiring someone adds only what is missing. Returns the rows written.
create or replace function rentals.open_leave_year(p_year integer)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_this integer := extract(year from rentals.manila_today())::integer;
  v_count integer;
  v_total integer := 0;
begin
  if v_uid is null or not (select rentals.has_hr_role('hr')) then
    raise exception 'Only HR opens a leave year.' using errcode = '42501';
  end if;
  if p_year is null or p_year < v_this - 1 or p_year > v_this + 1 then
    raise exception 'Choose last year, this year or next year.' using errcode = 'P0001';
  end if;
  -- One at a time, so two people pressing the button do not race.
  perform pg_advisory_xact_lock(hashtext('rentals.open_leave_year'));

  insert into rentals.leave_ledger (employee_id, leave_type_id, year, kind, days, source, note, created_by)
  select e.id, t.id, p_year, 'carry_over', b.balance_days, 'yearly', 'Carried over from ' || (p_year - 1), v_uid
  from rentals.employees e
  join rentals.leave_balances b on b.employee_id = e.id and b.year = p_year - 1 and b.balance_days > 0
  join rentals.leave_types t on t.id = b.leave_type_id and t.active and t.carries_over
  where e.status = 'active'
  on conflict do nothing;
  get diagnostics v_count = row_count;
  v_total := v_total + v_count;

  insert into rentals.leave_ledger (employee_id, leave_type_id, year, kind, days, source, note, created_by)
  select e.id, t.id, p_year, 'grant', t.yearly_allowance_days, 'yearly', 'Yearly allowance ' || p_year, v_uid
  from rentals.employees e
  cross join rentals.leave_types t
  where e.status = 'active' and t.active and t.yearly_allowance_days > 0
  on conflict do nothing;
  get diagnostics v_count = row_count;
  return v_total + v_count;
end
$$;

-- A manual entry by HR: days above zero are a grant, days below zero a reversal.
create or replace function rentals.adjust_leave(p_employee_id uuid, p_leave_type_id uuid, p_year integer, p_days integer, p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_note text := btrim(coalesce(p_note, ''));
  v_this integer := extract(year from rentals.manila_today())::integer;
  v_id uuid;
begin
  if v_uid is null or not (select rentals.has_hr_role('hr')) then
    raise exception 'Only HR changes a leave balance.' using errcode = '42501';
  end if;
  if not exists (select 1 from rentals.employees e where e.id = p_employee_id) then
    raise exception 'That employee was not found.' using errcode = 'P0002';
  end if;
  if not exists (select 1 from rentals.leave_types t where t.id = p_leave_type_id) then
    raise exception 'That leave type was not found.' using errcode = 'P0002';
  end if;
  if p_year is null or p_year < v_this - 1 or p_year > v_this + 1 then
    raise exception 'Choose last year, this year or next year.' using errcode = 'P0001';
  end if;
  if p_days is null or p_days = 0 or abs(p_days) > 366 then
    raise exception 'Enter the days to add, or a minus number to take days away.' using errcode = 'P0001';
  end if;
  if char_length(v_note) < 3 or char_length(v_note) > 300 then
    raise exception 'Say why, in 3 to 300 characters.' using errcode = 'P0001';
  end if;
  insert into rentals.leave_ledger (employee_id, leave_type_id, year, kind, days, source, note, created_by)
  values (p_employee_id, p_leave_type_id, p_year, case when p_days > 0 then 'grant' else 'reversal' end, p_days, 'manual', v_note, v_uid)
  returning id into v_id;
  return v_id;
end
$$;

revoke all on function rentals.open_leave_year(integer) from public, anon;
revoke all on function rentals.adjust_leave(uuid, uuid, integer, integer, text) from public, anon;
grant execute on function rentals.open_leave_year(integer) to authenticated;
grant execute on function rentals.adjust_leave(uuid, uuid, integer, integer, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 64: asking for, deciding and cancelling leave
-- ---------------------------------------------------------------------------

create or replace function rentals.request_leave(p_leave_type_id uuid, p_start date, p_end date, p_reason text default '', p_employee_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee uuid := rentals.hr_request_subject(p_employee_id);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_type rentals.leave_types%rowtype;
  v_dates date[];
  v_id uuid;
begin
  select * into v_type from rentals.leave_types t where t.id = p_leave_type_id and t.active;
  if not found then
    raise exception 'That leave type was not found, or is no longer in use.' using errcode = 'P0002';
  end if;
  if p_start is null or p_end is null or p_end < p_start or p_end - p_start > 92 then
    raise exception 'Enter the first and the last day of the leave, at most three months apart.' using errcode = 'P0001';
  end if;
  if extract(year from p_start) <> extract(year from p_end) then
    raise exception 'A leave request stays inside one calendar year. File one request for each year.' using errcode = 'P0001';
  end if;
  if p_start < rentals.manila_today() - 62 or p_end > rentals.manila_today() + 366 then
    raise exception 'The leave can start up to two months back and end up to a year ahead.' using errcode = 'P0001';
  end if;
  if char_length(v_reason) > 500 then
    raise exception 'Keep the reason to 500 characters.' using errcode = 'P0001';
  end if;
  if exists (
    select 1 from rentals.leave_requests r
    where r.employee_id = v_employee and r.status in ('pending', 'approved') and r.start_date <= p_end and r.end_date >= p_start) then
    raise exception 'Those dates overlap a leave that is already waiting or approved.' using errcode = 'P0001';
  end if;
  select coalesce(array_agg(s.work_date order by s.work_date), '{}') into v_dates
  from rentals.schedules s
  where s.employee_id = v_employee and s.work_date between p_start and p_end;
  if cardinality(v_dates) = 0 then
    raise exception 'There is no scheduled work day in those dates, so there is nothing to take leave from. Ask for the schedule first.' using errcode = 'P0001';
  end if;
  if v_type.is_paid and cardinality(v_dates) > rentals.leave_balance(v_employee, v_type.id, extract(year from p_start)::integer) then
    raise exception 'That is more days than the balance left for this leave type.' using errcode = 'P0001';
  end if;
  insert into rentals.leave_requests (employee_id, leave_type_id, start_date, end_date, leave_dates, reason, requested_by)
  values (v_employee, v_type.id, p_start, p_end, v_dates, v_reason, (select auth.uid()))
  returning id into v_id;
  return v_id;
end
$$;

create or replace function rentals.decide_leave(p_request_id uuid, p_approve boolean, p_note text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.leave_requests%rowtype;
  v_note text := btrim(coalesce(p_note, ''));
  v_paid boolean;
  v_year integer;
begin
  select * into v_row from rentals.leave_requests r where r.id = p_request_id for update;
  if not found or not rentals.hr_can_decide(v_row.employee_id) then
    if found and v_row.employee_id = (select rentals.my_employee_id()) then
      raise exception 'You cannot decide your own request.' using errcode = '42501';
    end if;
    raise exception 'That leave request could not be found.' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'This leave request was already decided.' using errcode = 'P0001';
  end if;
  if p_approve is null then
    raise exception 'Choose approve or decline.' using errcode = '22023';
  end if;
  if char_length(v_note) > 500 or (not p_approve and char_length(v_note) < 3) then
    raise exception 'Say why it is declined, in 3 to 500 characters.' using errcode = 'P0001';
  end if;
  if p_approve then
    v_year := extract(year from v_row.start_date)::integer;
    -- One decision at a time per employee: two approvals cannot both pass the checks below.
    perform pg_advisory_xact_lock(hashtext('rentals.leave:' || v_row.employee_id::text));
    if exists (
      select 1 from rentals.leave_requests r
      where r.employee_id = v_row.employee_id and r.status = 'approved' and r.id <> v_row.id
        and r.start_date <= v_row.end_date and r.end_date >= v_row.start_date) then
      raise exception 'Those dates overlap a leave that is already approved.' using errcode = 'P0001';
    end if;
    select t.is_paid into v_paid from rentals.leave_types t where t.id = v_row.leave_type_id;
    if v_paid and cardinality(v_row.leave_dates) > rentals.leave_balance(v_row.employee_id, v_row.leave_type_id, v_year) then
      raise exception 'The balance for this leave type is no longer enough. Decline it, or add to the balance first.' using errcode = 'P0001';
    end if;
    insert into rentals.leave_ledger (employee_id, leave_type_id, year, kind, days, source, leave_request_id, created_by)
    values (v_row.employee_id, v_row.leave_type_id, v_year, 'use', -cardinality(v_row.leave_dates), 'request', v_row.id, (select auth.uid()));
  end if;
  update rentals.leave_requests r
  set status = case when p_approve then 'approved' else 'declined' end, decided_by = (select auth.uid()), decided_at = now(), decision_note = v_note
  where r.id = p_request_id;
end
$$;

-- The employee withdraws a request that is still waiting. An approved leave is
-- cancelled by someone who could have approved it, and its days come back.
create or replace function rentals.cancel_leave(p_request_id uuid, p_note text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.leave_requests%rowtype;
  v_note text := btrim(coalesce(p_note, ''));
  v_mine boolean;
  v_decider boolean;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  select * into v_row from rentals.leave_requests r where r.id = p_request_id for update;
  v_mine := found and coalesce(v_row.employee_id = (select rentals.my_employee_id()), false);
  v_decider := found and coalesce(rentals.hr_can_decide(v_row.employee_id), false);
  if not found or not (v_mine or v_decider) then
    raise exception 'That leave request could not be found.' using errcode = 'P0002';
  end if;
  if char_length(v_note) > 500 then
    raise exception 'Keep the note to 500 characters.' using errcode = 'P0001';
  end if;
  if v_row.status = 'pending' then
    null;
  elsif v_row.status = 'approved' then
    if not v_decider then
      raise exception 'This leave is approved. Ask your supervisor or HR to cancel it.' using errcode = '42501';
    end if;
    insert into rentals.leave_ledger (employee_id, leave_type_id, year, kind, days, source, leave_request_id, note, created_by)
    values (v_row.employee_id, v_row.leave_type_id, extract(year from v_row.start_date)::integer, 'reversal', cardinality(v_row.leave_dates), 'request', v_row.id, 'Leave cancelled', (select auth.uid()));
  else
    raise exception 'This leave request was already decided.' using errcode = 'P0001';
  end if;
  update rentals.leave_requests r
  set status = 'cancelled', decided_by = (select auth.uid()), decided_at = now(), decision_note = v_note
  where r.id = p_request_id;
end
$$;

revoke all on function rentals.request_leave(uuid, date, date, text, uuid) from public, anon;
revoke all on function rentals.decide_leave(uuid, boolean, text) from public, anon;
revoke all on function rentals.cancel_leave(uuid, text) from public, anon;
grant execute on function rentals.request_leave(uuid, date, date, text, uuid) to authenticated;
grant execute on function rentals.decide_leave(uuid, boolean, text) to authenticated;
grant execute on function rentals.cancel_leave(uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Attendance: a date of an approved leave is "on leave", not absent.
-- The function of 0024, with the two leave columns filled in.
-- ---------------------------------------------------------------------------

create or replace function rentals.attendance_days(p_employee_id uuid, p_from date, p_to date)
returns table (
  work_date date,
  scheduled boolean,
  shift_start timestamptz,
  shift_end timestamptz,
  scheduled_minutes integer,
  time_in timestamptz,
  time_out timestamptz,
  complete boolean,
  regular_minutes integer,
  late_minutes integer,
  undertime_minutes integer,
  absent boolean,
  extra_minutes integer,
  approved_overtime_minutes integer,
  overtime_minutes integer,
  overtime_kind text,
  holiday_kind text,
  on_leave boolean,
  leave_paid boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with days as (
    select d::date as work_date
    from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as d
  ),
  base as (
    select
      d.work_date,
      s.id is not null as scheduled,
      (d.work_date + s.start_time) at time zone 'Asia/Manila' as shift_start,
      (d.work_date + s.end_time + case when s.end_time <= s.start_time then interval '1 day' else interval '0' end) at time zone 'Asia/Manila' as shift_end,
      case when s.id is not null then rentals.shift_minutes(s.start_time, s.end_time, s.break_minutes) end as scheduled_minutes,
      a.effective_in as time_in,
      a.effective_out as time_out,
      coalesce((select o.minutes from rentals.overtime_requests o where o.employee_id = p_employee_id and o.work_date = d.work_date and o.status = 'approved'), 0) as approved_ot,
      h.kind as holiday_kind,
      lv.is_paid as leave_paid,
      coalesce((rentals.hr_setting('late_grace_minutes') #>> '{}')::integer, 0) as grace
    from days d
    left join rentals.schedules s on s.employee_id = p_employee_id and s.work_date = d.work_date
    left join rentals.attendance a on a.employee_id = p_employee_id and a.work_date = d.work_date
    left join rentals.holidays h on h.holiday_date = d.work_date
    left join lateral (
      select t.is_paid
      from rentals.leave_requests r join rentals.leave_types t on t.id = r.leave_type_id
      where r.employee_id = p_employee_id and r.status = 'approved' and d.work_date = any (r.leave_dates)
      limit 1
    ) lv on true
  ),
  late as (
    select b.*,
      case
        when b.scheduled and b.time_in is not null then
          least(
            b.scheduled_minutes,
            case
              when floor(extract(epoch from (b.time_in - b.shift_start)) / 60) <= b.grace then 0
              else floor(extract(epoch from (b.time_in - b.shift_start)) / 60)::integer
            end
          )
        else 0
      end as late_minutes
    from base b
  ),
  under as (
    select l.*,
      case
        when l.scheduled and l.time_out is not null then
          least(l.scheduled_minutes - l.late_minutes, greatest(0, floor(extract(epoch from (l.shift_end - l.time_out)) / 60)::integer))
        else 0
      end as undertime_minutes,
      case
        when l.time_in is null or l.time_out is null then 0
        when l.scheduled then greatest(0, floor(extract(epoch from (l.time_out - l.shift_end)) / 60)::integer)
        else greatest(0, floor(extract(epoch from (l.time_out - l.time_in)) / 60)::integer)
      end as extra_minutes
    from late l
  )
  select
    u.work_date,
    u.scheduled,
    u.shift_start,
    u.shift_end,
    coalesce(u.scheduled_minutes, 0),
    u.time_in,
    u.time_out,
    u.time_in is not null and u.time_out is not null,
    case when u.scheduled and u.time_in is not null and u.time_out is not null then u.scheduled_minutes - u.late_minutes - u.undertime_minutes else 0 end,
    u.late_minutes,
    u.undertime_minutes,
    u.scheduled and u.time_in is null and u.work_date < rentals.manila_today() and u.leave_paid is null,
    u.extra_minutes,
    u.approved_ot,
    least(u.approved_ot, u.extra_minutes),
    case
      when u.holiday_kind = 'regular' then 'regular_holiday'
      when u.holiday_kind = 'special' then 'special_holiday'
      when not u.scheduled then 'rest_day'
      else 'ordinary'
    end,
    u.holiday_kind,
    u.leave_paid is not null,
    u.leave_paid
  from under u
  order by u.work_date
$$;

revoke all on function rentals.attendance_days(uuid, date, date) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Row policies. Reads only: every write goes through the functions above.
-- ---------------------------------------------------------------------------

alter table rentals.leave_types enable row level security;
revoke all on rentals.leave_types from public, anon, authenticated;
grant select on rentals.leave_types to authenticated;
grant select, insert, update on rentals.leave_types to app_rentals;

drop policy if exists leave_types_select_staff on rentals.leave_types;
create policy leave_types_select_staff on rentals.leave_types
  for select to authenticated
  using ((select rentals.has_any_hr_role()) or (select rentals.my_employee_id()) is not null);

alter table rentals.leave_requests enable row level security;
revoke all on rentals.leave_requests from public, anon, authenticated;
grant select on rentals.leave_requests to authenticated;
grant select, insert, update on rentals.leave_requests to app_rentals;

drop policy if exists leave_requests_select_visible on rentals.leave_requests;
create policy leave_requests_select_visible on rentals.leave_requests
  for select to authenticated
  using (rentals.can_see_employee(employee_id));

alter table rentals.leave_ledger enable row level security;
revoke all on rentals.leave_ledger from public, anon, authenticated;
grant select on rentals.leave_ledger to authenticated;
grant select, insert on rentals.leave_ledger to app_rentals;

drop policy if exists leave_ledger_select_visible on rentals.leave_ledger;
create policy leave_ledger_select_visible on rentals.leave_ledger
  for select to authenticated
  using (rentals.can_see_employee(employee_id));

alter table rentals.leave_balances enable row level security;
revoke all on rentals.leave_balances from public, anon, authenticated;
grant select on rentals.leave_balances to authenticated;
grant select, insert, update on rentals.leave_balances to app_rentals;

drop policy if exists leave_balances_select_visible on rentals.leave_balances;
create policy leave_balances_select_visible on rentals.leave_balances
  for select to authenticated
  using (rentals.can_see_employee(employee_id));
