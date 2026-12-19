-- Triple R Rentals · build step 21 · pay periods, locking, payroll-ready
-- export. SPEC §2, §5.7 (rules 66 to 69), §6.5, §8.3.
--
--   rule 66  a pay period has a start, an end and a status: open, review,
--            locked. Periods do not overlap
--   rule 67  locking a pay period freezes every attendance, leave and
--            overtime record inside it. Nothing in a locked period changes.
--            A correction after locking is entered as an adjustment in the
--            next open period
--   rule 68  locking produces payroll_inputs, one row per employee: days
--            worked, hours, late and undertime minutes, approved overtime by
--            kind, paid and unpaid leave days, holiday hours, and the
--            compensation row in force. It downloads as a CSV. It contains
--            no computed pay
--   rule 69  locking a period and downloading the export are written to
--            audit_log
--
-- SPEC §2: this system prepares payroll inputs. It does not compute pay, tax
-- or government contributions, so there is no pay formula and no statutory
-- table anywhere in this file.
--
-- Who reads what (enforced here):
--   pay_periods          anyone with an HR role or an employee record (so a
--                        person can see why a date is closed)
--   payroll_adjustments  hr, payroll, admin
--   payroll_inputs       payroll and the admin only: each row carries the pay
--                        rate in force (rule 56). Not HR, not a supervisor,
--                        not the employee the row is about
-- Every write goes through a function below.
--
-- Decisions where the SPEC is silent:
--   * HR or payroll makes a period, sends it to review and reopens it.
--     Payroll or the admin locks it and downloads the export, because the
--     export carries pay rates. A period is at most 62 days long.
--   * A period is locked only from `review`, only after its last day, and
--     only when nothing inside it is still waiting: no correction, overtime
--     or leave request to decide, and nobody still clocked in.
--   * Frozen with a locked period: attendance, corrections, overtime
--     requests, leave requests, and also schedules and holidays on its
--     dates, because the figures are computed from them.
--   * One row per employee who is active (and was hired on or before the
--     last day) or who has a schedule or attendance inside the period.
--   * "Days worked" counts days with both a time in and a time out. Durations
--     are whole minutes. "Holiday minutes" are the regular minutes worked on
--     a listed holiday, by kind; overtime on a holiday is in the overtime
--     columns of that kind.
--   * The compensation row in force is the one with the latest effective
--     date on or before the last day of the period; of two with the same
--     date, the one entered later. None is not an error: the columns are
--     empty and the screen says so.
--   * An adjustment names an employee, a date inside a locked period, which
--     figure, by how much (a signed whole number of minutes or days) and a
--     note. It is attached to the earliest open period that starts after
--     that date, and is copied onto that period's payroll_inputs row when it
--     locks. It never changes the computed figures of either period.
--   * The audit rows for locking and downloading name the period, never a
--     figure or a rate.

-- ---------------------------------------------------------------------------
-- Rule 66: pay periods
-- ---------------------------------------------------------------------------

create table if not exists rentals.pay_periods (
  id uuid primary key default gen_random_uuid(),
  start_date date not null,
  end_date date not null,
  status text not null default 'open' constraint pay_periods_status_check check (status in ('open', 'review', 'locked')),
  locked_at timestamptz,
  locked_by uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pay_periods_range_check check (end_date >= start_date and end_date - start_date <= 61),
  constraint pay_periods_locked_check check ((status = 'locked') = (locked_at is not null)),
  constraint pay_periods_start_unique unique (start_date)
);

create index if not exists pay_periods_dates_idx on rentals.pay_periods (start_date, end_date);

drop trigger if exists pay_periods_touch on rentals.pay_periods;
create trigger pay_periods_touch
  before update on rentals.pay_periods
  for each row execute function rentals.touch();

-- No overlap, fixed dates, and a locked period never changes: on every
-- connection. Locking itself goes through lock_pay_period(), which sets the flag.
create or replace function rentals.pay_periods_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.status <> 'open' then
      raise exception 'Only an open pay period can be removed.' using errcode = 'P0001';
    end if;
    return old;
  end if;
  if tg_op = 'UPDATE' then
    if old.status = 'locked' then
      raise exception 'This pay period is locked. Nothing in it changes.' using errcode = 'P0001';
    end if;
    if new.start_date <> old.start_date or new.end_date <> old.end_date then
      raise exception 'The dates of a pay period do not change. Remove it while it is open and make another.' using errcode = 'P0001';
    end if;
    if new.status = 'locked' and coalesce(current_setting('rentals.pay_period_rule', true), '') <> 'on' then
      raise exception 'A pay period is locked with the lock button, which also makes the payroll inputs.' using errcode = 'P0001';
    end if;
    return new;
  end if;
  if new.status <> 'open' then
    raise exception 'A pay period starts open.' using errcode = 'P0001';
  end if;
  -- One at a time, so two new periods cannot both pass the overlap check.
  perform pg_advisory_xact_lock(hashtext('rentals.pay_periods'));
  if exists (select 1 from rentals.pay_periods p where p.start_date <= new.end_date and p.end_date >= new.start_date) then
    raise exception 'Those dates overlap another pay period.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.pay_periods_guard() from public, anon, authenticated;

drop trigger if exists pay_periods_guard on rentals.pay_periods;
create trigger pay_periods_guard
  before insert or update or delete on rentals.pay_periods
  for each row execute function rentals.pay_periods_guard();

drop trigger if exists pay_periods_no_truncate on rentals.pay_periods;
create trigger pay_periods_no_truncate
  before truncate on rentals.pay_periods
  for each statement execute function rentals.refuse_change();

create or replace function rentals.save_pay_period(p_start date, p_end date)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if (select auth.uid()) is null or not (select rentals.is_hr_office()) then
    raise exception 'Only HR or payroll makes a pay period.' using errcode = '42501';
  end if;
  if p_start is null or p_end is null or p_end < p_start or p_end - p_start > 61 then
    raise exception 'Enter the first and the last day of the pay period, at most 62 days.' using errcode = 'P0001';
  end if;
  if p_start < rentals.manila_today() - 366 or p_end > rentals.manila_today() + 366 then
    raise exception 'A pay period lies within a year of today.' using errcode = 'P0001';
  end if;
  insert into rentals.pay_periods (start_date, end_date, created_by)
  values (p_start, p_end, (select auth.uid()))
  returning id into v_id;
  return v_id;
end
$$;

-- ---------------------------------------------------------------------------
-- Rule 67: adjustments. A correction after locking, entered in the next open
-- period.
-- ---------------------------------------------------------------------------

create table if not exists rentals.payroll_adjustments (
  id uuid primary key default gen_random_uuid(),
  -- The open period the adjustment is entered in.
  pay_period_id uuid not null references rentals.pay_periods (id) on delete restrict,
  employee_id uuid not null references rentals.employees (id) on delete restrict,
  -- The date being corrected: inside a locked period.
  for_date date not null,
  item text not null constraint payroll_adjustments_item_check check (item in (
    'days_worked', 'regular_minutes', 'late_minutes', 'undertime_minutes', 'absences',
    'overtime_ordinary_minutes', 'overtime_rest_day_minutes', 'overtime_regular_holiday_minutes', 'overtime_special_holiday_minutes',
    'paid_leave_days', 'unpaid_leave_days', 'regular_holiday_minutes', 'special_holiday_minutes')),
  -- Signed: minutes for a *_minutes item, days otherwise.
  amount integer not null constraint payroll_adjustments_amount_check check (amount <> 0 and abs(amount) <= 100000),
  note text not null constraint payroll_adjustments_note_check check (char_length(btrim(note)) between 3 and 300),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists payroll_adjustments_period_idx on rentals.payroll_adjustments (pay_period_id, employee_id);

-- An adjustment is never rewritten, and is frozen with its period.
create or replace function rentals.payroll_adjustments_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'An adjustment is not rewritten. Remove it and enter another.' using errcode = 'P0001';
  end if;
  if exists (select 1 from rentals.pay_periods p where p.id = old.pay_period_id and p.status = 'locked') then
    raise exception 'This adjustment is in a locked pay period. Nothing in it changes.' using errcode = 'P0001';
  end if;
  return old;
end
$$;

revoke all on function rentals.payroll_adjustments_guard() from public, anon, authenticated;

drop trigger if exists payroll_adjustments_guard on rentals.payroll_adjustments;
create trigger payroll_adjustments_guard
  before update or delete on rentals.payroll_adjustments
  for each row execute function rentals.payroll_adjustments_guard();

create or replace function rentals.delete_pay_period(p_period_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if (select auth.uid()) is null or not (select rentals.is_hr_office()) then
    raise exception 'Only HR or payroll removes a pay period.' using errcode = '42501';
  end if;
  select p.status into v_status from rentals.pay_periods p where p.id = p_period_id for update;
  if v_status is null then
    raise exception 'That pay period was not found.' using errcode = 'P0002';
  end if;
  if v_status <> 'open' then
    raise exception 'Only an open pay period can be removed.' using errcode = 'P0001';
  end if;
  if exists (select 1 from rentals.payroll_adjustments a where a.pay_period_id = p_period_id) then
    raise exception 'This pay period holds adjustments. Remove them first.' using errcode = 'P0001';
  end if;
  delete from rentals.pay_periods p where p.id = p_period_id;
end
$$;

-- open → review, or review → open. Locking is lock_pay_period().
create or replace function rentals.set_pay_period_status(p_period_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_status text;
begin
  if (select auth.uid()) is null or not (select rentals.is_hr_office()) then
    raise exception 'Only HR or payroll moves a pay period.' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('open', 'review') then
    raise exception 'Choose open or review.' using errcode = '22023';
  end if;
  select p.status into v_status from rentals.pay_periods p where p.id = p_period_id for update;
  if v_status is null then
    raise exception 'That pay period was not found.' using errcode = 'P0002';
  end if;
  if v_status = 'locked' then
    raise exception 'This pay period is locked. Nothing in it changes.' using errcode = 'P0001';
  end if;
  update rentals.pay_periods p set status = p_status where p.id = p_period_id and p.status <> p_status;
end
$$;

revoke all on function rentals.save_pay_period(date, date) from public, anon;
revoke all on function rentals.delete_pay_period(uuid) from public, anon;
revoke all on function rentals.set_pay_period_status(uuid, text) from public, anon;
grant execute on function rentals.save_pay_period(date, date) to authenticated;
grant execute on function rentals.delete_pay_period(uuid) to authenticated;
grant execute on function rentals.set_pay_period_status(uuid, text) to authenticated;

-- Is any date from p_from to p_to inside a locked pay period? Never null.
create or replace function rentals.in_locked_period(p_from date, p_to date default null)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_from is not null and exists (
    select 1 from rentals.pay_periods p
    where p.status = 'locked' and p.start_date <= coalesce(p_to, p_from) and p.end_date >= p_from)
$$;

revoke all on function rentals.in_locked_period(date, date) from public, anon;
grant execute on function rentals.in_locked_period(date, date) to authenticated, app_rentals;

create or replace function rentals.add_payroll_adjustment(p_employee_id uuid, p_for_date date, p_item text, p_amount integer, p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text := btrim(coalesce(p_note, ''));
  v_period uuid;
  v_id uuid;
begin
  if (select auth.uid()) is null or not (select rentals.is_hr_office()) then
    raise exception 'Only HR or payroll enters an adjustment.' using errcode = '42501';
  end if;
  if not exists (select 1 from rentals.employees e where e.id = p_employee_id) then
    raise exception 'That employee was not found.' using errcode = 'P0002';
  end if;
  if not rentals.in_locked_period(p_for_date) then
    raise exception 'That date is not in a locked pay period. Fix the record itself: a correction, an overtime request or a leave.' using errcode = 'P0001';
  end if;
  if p_item is null or p_item not in (
    'days_worked', 'regular_minutes', 'late_minutes', 'undertime_minutes', 'absences',
    'overtime_ordinary_minutes', 'overtime_rest_day_minutes', 'overtime_regular_holiday_minutes', 'overtime_special_holiday_minutes',
    'paid_leave_days', 'unpaid_leave_days', 'regular_holiday_minutes', 'special_holiday_minutes') then
    raise exception 'Choose which figure to adjust.' using errcode = '22023';
  end if;
  if p_amount is null or p_amount = 0 or abs(p_amount) > 100000 then
    raise exception 'Enter by how much: a whole number, not zero.' using errcode = 'P0001';
  end if;
  if char_length(v_note) < 3 or char_length(v_note) > 300 then
    raise exception 'Say why, in 3 to 300 characters.' using errcode = 'P0001';
  end if;
  select p.id into v_period
  from rentals.pay_periods p
  where p.status = 'open' and p.start_date > p_for_date
  order by p.start_date
  limit 1
  for update;
  if v_period is null then
    raise exception 'There is no open pay period after that date. Make the next pay period first.' using errcode = 'P0001';
  end if;
  insert into rentals.payroll_adjustments (pay_period_id, employee_id, for_date, item, amount, note, created_by)
  values (v_period, p_employee_id, p_for_date, p_item, p_amount, v_note, (select auth.uid()))
  returning id into v_id;
  return v_id;
end
$$;

create or replace function rentals.remove_payroll_adjustment(p_adjustment_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select rentals.is_hr_office()) then
    raise exception 'Only HR or payroll removes an adjustment.' using errcode = '42501';
  end if;
  delete from rentals.payroll_adjustments a where a.id = p_adjustment_id;
  if not found then
    raise exception 'That adjustment was not found.' using errcode = 'P0002';
  end if;
end
$$;

revoke all on function rentals.add_payroll_adjustment(uuid, date, text, integer, text) from public, anon;
revoke all on function rentals.remove_payroll_adjustment(uuid) from public, anon;
grant execute on function rentals.add_payroll_adjustment(uuid, date, text, integer, text) to authenticated;
grant execute on function rentals.remove_payroll_adjustment(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 67: the freeze. One trigger function for every record a locked period
-- is computed from. It reads the date columns by name, whichever the table has.
-- ---------------------------------------------------------------------------

create or replace function rentals.hr_freeze()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_from date;
  v_to date;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    v_row := to_jsonb(old);
    v_from := coalesce(v_row ->> 'work_date', v_row ->> 'holiday_date', v_row ->> 'start_date')::date;
    v_to := coalesce((v_row ->> 'end_date')::date, v_from);
    if rentals.in_locked_period(v_from, v_to) then
      raise exception 'That date is in a locked pay period, so nothing on it changes. Enter an adjustment in the next open pay period instead.' using errcode = 'P0001';
    end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v_row := to_jsonb(new);
    v_from := coalesce(v_row ->> 'work_date', v_row ->> 'holiday_date', v_row ->> 'start_date')::date;
    v_to := coalesce((v_row ->> 'end_date')::date, v_from);
    if rentals.in_locked_period(v_from, v_to) then
      raise exception 'That date is in a locked pay period, so nothing on it changes. Enter an adjustment in the next open pay period instead.' using errcode = 'P0001';
    end if;
    return new;
  end if;
  return old;
end
$$;

revoke all on function rentals.hr_freeze() from public, anon, authenticated;

drop trigger if exists attendance_freeze on rentals.attendance;
create trigger attendance_freeze
  before insert or update or delete on rentals.attendance
  for each row execute function rentals.hr_freeze();

drop trigger if exists attendance_corrections_freeze on rentals.attendance_corrections;
create trigger attendance_corrections_freeze
  before insert or update or delete on rentals.attendance_corrections
  for each row execute function rentals.hr_freeze();

drop trigger if exists overtime_requests_freeze on rentals.overtime_requests;
create trigger overtime_requests_freeze
  before insert or update or delete on rentals.overtime_requests
  for each row execute function rentals.hr_freeze();

drop trigger if exists leave_requests_freeze on rentals.leave_requests;
create trigger leave_requests_freeze
  before insert or update or delete on rentals.leave_requests
  for each row execute function rentals.hr_freeze();

drop trigger if exists schedules_freeze on rentals.schedules;
create trigger schedules_freeze
  before insert or update or delete on rentals.schedules
  for each row execute function rentals.hr_freeze();

drop trigger if exists holidays_freeze on rentals.holidays;
create trigger holidays_freeze
  before insert or update or delete on rentals.holidays
  for each row execute function rentals.hr_freeze();

-- ---------------------------------------------------------------------------
-- Rule 68: the figures of a period, and the rows locking produces
-- ---------------------------------------------------------------------------

-- Internal: one row per employee for any range of dates. No permission check
-- and no pay: it is called by the preview and by the lock.
create or replace function rentals.period_figures(p_start date, p_end date)
returns table (
  employee_id uuid,
  employee_no text,
  full_name text,
  days_worked integer,
  regular_minutes integer,
  late_minutes integer,
  undertime_minutes integer,
  absences integer,
  overtime_ordinary_minutes integer,
  overtime_rest_day_minutes integer,
  overtime_regular_holiday_minutes integer,
  overtime_special_holiday_minutes integer,
  paid_leave_days integer,
  unpaid_leave_days integer,
  regular_holiday_minutes integer,
  special_holiday_minutes integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select
    e.id, e.employee_no, e.full_name,
    f.days_worked, f.regular_minutes, f.late_minutes, f.undertime_minutes, f.absences,
    f.ot_ordinary, f.ot_rest_day, f.ot_regular_holiday, f.ot_special_holiday,
    f.paid_leave_days, f.unpaid_leave_days, f.regular_holiday_minutes, f.special_holiday_minutes
  from rentals.employees e
  cross join lateral (
    select
      coalesce(count(*) filter (where d.complete), 0)::integer as days_worked,
      coalesce(sum(d.regular_minutes), 0)::integer as regular_minutes,
      coalesce(sum(d.late_minutes), 0)::integer as late_minutes,
      coalesce(sum(d.undertime_minutes), 0)::integer as undertime_minutes,
      coalesce(count(*) filter (where d.absent), 0)::integer as absences,
      coalesce(sum(d.overtime_minutes) filter (where d.overtime_kind = 'ordinary'), 0)::integer as ot_ordinary,
      coalesce(sum(d.overtime_minutes) filter (where d.overtime_kind = 'rest_day'), 0)::integer as ot_rest_day,
      coalesce(sum(d.overtime_minutes) filter (where d.overtime_kind = 'regular_holiday'), 0)::integer as ot_regular_holiday,
      coalesce(sum(d.overtime_minutes) filter (where d.overtime_kind = 'special_holiday'), 0)::integer as ot_special_holiday,
      coalesce(count(*) filter (where d.on_leave and d.leave_paid), 0)::integer as paid_leave_days,
      coalesce(count(*) filter (where d.on_leave and not d.leave_paid), 0)::integer as unpaid_leave_days,
      coalesce(sum(d.regular_minutes) filter (where d.holiday_kind = 'regular'), 0)::integer as regular_holiday_minutes,
      coalesce(sum(d.regular_minutes) filter (where d.holiday_kind = 'special'), 0)::integer as special_holiday_minutes
    from rentals.attendance_days(e.id, p_start, p_end) d
  ) f
  where (e.status = 'active' and (e.hired_on is null or e.hired_on <= p_end))
     or exists (select 1 from rentals.schedules s where s.employee_id = e.id and s.work_date between p_start and p_end)
     or exists (select 1 from rentals.attendance a where a.employee_id = e.id and a.work_date between p_start and p_end)
  order by e.full_name, e.id
$$;

revoke all on function rentals.period_figures(date, date) from public, anon, authenticated;

-- What still stands in the way of locking: counts only, no names.
create or replace function rentals.pay_period_blockers(p_period_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_period rentals.pay_periods%rowtype;
begin
  if (select auth.uid()) is null or not (select rentals.is_hr_office()) then
    raise exception 'Only HR or payroll reviews a pay period.' using errcode = '42501';
  end if;
  select * into v_period from rentals.pay_periods p where p.id = p_period_id;
  if not found then
    raise exception 'That pay period was not found.' using errcode = 'P0002';
  end if;
  return jsonb_build_object(
    'not_over', v_period.end_date >= rentals.manila_today(),
    'corrections', (select count(*) from rentals.attendance_corrections c where c.status = 'pending' and c.work_date between v_period.start_date and v_period.end_date),
    'overtime', (select count(*) from rentals.overtime_requests o where o.status = 'pending' and o.work_date between v_period.start_date and v_period.end_date),
    'leave', (select count(*) from rentals.leave_requests r where r.status = 'pending' and r.start_date <= v_period.end_date and r.end_date >= v_period.start_date),
    'clocked_in', (select count(*) from rentals.attendance a where a.effective_out is null and a.work_date between v_period.start_date and v_period.end_date)
  );
end
$$;

-- The figures of a period before it is locked, for review. No pay: HR may see it.
create or replace function rentals.pay_period_preview(p_period_id uuid)
returns table (
  employee_id uuid,
  employee_no text,
  full_name text,
  days_worked integer,
  regular_minutes integer,
  late_minutes integer,
  undertime_minutes integer,
  absences integer,
  overtime_ordinary_minutes integer,
  overtime_rest_day_minutes integer,
  overtime_regular_holiday_minutes integer,
  overtime_special_holiday_minutes integer,
  paid_leave_days integer,
  unpaid_leave_days integer,
  regular_holiday_minutes integer,
  special_holiday_minutes integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_period rentals.pay_periods%rowtype;
begin
  if (select auth.uid()) is null or not (select rentals.is_hr_office()) then
    raise exception 'Only HR or payroll reviews a pay period.' using errcode = '42501';
  end if;
  select * into v_period from rentals.pay_periods p where p.id = p_period_id;
  if not found then
    raise exception 'That pay period was not found.' using errcode = 'P0002';
  end if;
  return query select * from rentals.period_figures(v_period.start_date, v_period.end_date);
end
$$;

revoke all on function rentals.pay_period_blockers(uuid) from public, anon;
revoke all on function rentals.pay_period_preview(uuid) from public, anon;
grant execute on function rentals.pay_period_blockers(uuid) to authenticated;
grant execute on function rentals.pay_period_preview(uuid) to authenticated;

create table if not exists rentals.payroll_inputs (
  id uuid primary key default gen_random_uuid(),
  pay_period_id uuid not null references rentals.pay_periods (id) on delete restrict,
  employee_id uuid not null references rentals.employees (id) on delete restrict,
  -- As they were at the lock.
  employee_no text not null default '',
  full_name text not null,
  days_worked integer not null,
  regular_minutes integer not null,
  late_minutes integer not null,
  undertime_minutes integer not null,
  absences integer not null,
  overtime_ordinary_minutes integer not null,
  overtime_rest_day_minutes integer not null,
  overtime_regular_holiday_minutes integer not null,
  overtime_special_holiday_minutes integer not null,
  paid_leave_days integer not null,
  unpaid_leave_days integer not null,
  regular_holiday_minutes integer not null,
  special_holiday_minutes integer not null,
  -- The compensation row in force (rule 56), copied so the export reads one table. Empty when none was entered.
  compensation_id uuid references rentals.compensation (id) on delete restrict,
  pay_type text,
  rate_centavos bigint,
  compensation_effective_date date,
  -- The adjustments entered in this period for dates in earlier, locked periods: [{for_date, item, amount, note}].
  adjustments jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payroll_inputs_one_per_employee unique (pay_period_id, employee_id),
  constraint payroll_inputs_compensation_check check ((compensation_id is null) = (rate_centavos is null) and (compensation_id is null) = (pay_type is null))
);

-- Written once, at the lock, and never again.
create or replace function rentals.payroll_inputs_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and coalesce(current_setting('rentals.pay_period_rule', true), '') = 'on' then
    return new;
  end if;
  raise exception 'Payroll inputs are made by locking a pay period, and never change.' using errcode = 'P0001';
end
$$;

revoke all on function rentals.payroll_inputs_guard() from public, anon, authenticated;

drop trigger if exists payroll_inputs_guard on rentals.payroll_inputs;
create trigger payroll_inputs_guard
  before insert or update or delete on rentals.payroll_inputs
  for each row execute function rentals.payroll_inputs_guard();

drop trigger if exists payroll_inputs_no_truncate on rentals.payroll_inputs;
create trigger payroll_inputs_no_truncate
  before truncate on rentals.payroll_inputs
  for each statement execute function rentals.refuse_change();

-- Rules 67 to 69: lock. Returns how many payroll_inputs rows were made.
create or replace function rentals.lock_pay_period(p_period_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_period rentals.pay_periods%rowtype;
  v_count integer;
begin
  if (select auth.uid()) is null or not (select rentals.has_hr_role('payroll')) then
    raise exception 'Only payroll or the admin locks a pay period.' using errcode = '42501';
  end if;
  select * into v_period from rentals.pay_periods p where p.id = p_period_id for update;
  if not found then
    raise exception 'That pay period was not found.' using errcode = 'P0002';
  end if;
  if v_period.status = 'locked' then
    raise exception 'This pay period is already locked.' using errcode = 'P0001';
  end if;
  if v_period.status <> 'review' then
    raise exception 'Send the pay period to review first.' using errcode = 'P0001';
  end if;
  if v_period.end_date >= rentals.manila_today() then
    raise exception 'A pay period is locked after its last day.' using errcode = 'P0001';
  end if;
  if exists (select 1 from rentals.attendance_corrections c where c.status = 'pending' and c.work_date between v_period.start_date and v_period.end_date)
     or exists (select 1 from rentals.overtime_requests o where o.status = 'pending' and o.work_date between v_period.start_date and v_period.end_date)
     or exists (select 1 from rentals.leave_requests r where r.status = 'pending' and r.start_date <= v_period.end_date and r.end_date >= v_period.start_date) then
    raise exception 'A correction, overtime or leave request inside this pay period is still waiting. Decide it first.' using errcode = 'P0001';
  end if;
  if exists (select 1 from rentals.attendance a where a.effective_out is null and a.work_date between v_period.start_date and v_period.end_date) then
    raise exception 'Someone is still clocked in on a date inside this pay period. Close that attendance with a correction first.' using errcode = 'P0001';
  end if;

  perform set_config('rentals.pay_period_rule', 'on', true);
  insert into rentals.payroll_inputs (
    pay_period_id, employee_id, employee_no, full_name, days_worked, regular_minutes, late_minutes, undertime_minutes, absences,
    overtime_ordinary_minutes, overtime_rest_day_minutes, overtime_regular_holiday_minutes, overtime_special_holiday_minutes,
    paid_leave_days, unpaid_leave_days, regular_holiday_minutes, special_holiday_minutes,
    compensation_id, pay_type, rate_centavos, compensation_effective_date, adjustments)
  select
    v_period.id, f.employee_id, f.employee_no, f.full_name, f.days_worked, f.regular_minutes, f.late_minutes, f.undertime_minutes, f.absences,
    f.overtime_ordinary_minutes, f.overtime_rest_day_minutes, f.overtime_regular_holiday_minutes, f.overtime_special_holiday_minutes,
    f.paid_leave_days, f.unpaid_leave_days, f.regular_holiday_minutes, f.special_holiday_minutes,
    c.id, c.pay_type, c.rate_centavos, c.effective_date,
    coalesce((
      select jsonb_agg(jsonb_build_object('for_date', a.for_date, 'item', a.item, 'amount', a.amount, 'note', a.note) order by a.for_date, a.created_at, a.id)
      from rentals.payroll_adjustments a
      where a.pay_period_id = v_period.id and a.employee_id = f.employee_id), '[]'::jsonb)
  from (
    select * from rentals.period_figures(v_period.start_date, v_period.end_date)
    union all
    -- Someone with an adjustment here and nothing else in the period still gets their row.
    select e.id, e.employee_no, e.full_name, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0
    from rentals.employees e
    where exists (select 1 from rentals.payroll_adjustments a where a.pay_period_id = v_period.id and a.employee_id = e.id)
      and not exists (select 1 from rentals.period_figures(v_period.start_date, v_period.end_date) g where g.employee_id = e.id)
  ) f
  left join lateral (
    select c.id, c.pay_type, c.rate_centavos, c.effective_date
    from rentals.compensation c
    where c.employee_id = f.employee_id and c.effective_date <= v_period.end_date
    order by c.effective_date desc, c.created_at desc, c.id desc
    limit 1
  ) c on true;
  get diagnostics v_count = row_count;

  update rentals.pay_periods p set status = 'locked', locked_at = now(), locked_by = (select auth.uid()) where p.id = v_period.id;
  perform set_config('rentals.pay_period_rule', '', true);

  -- Rule 69. Which period and how many rows; never a figure or a rate.
  perform rentals.audit_write(
    'pay_period.locked', 'pay_periods', v_period.id::text,
    null, jsonb_build_object('start_date', v_period.start_date, 'end_date', v_period.end_date, 'employees', v_count)
  );
  return v_count;
end
$$;

-- Rules 68 and 69: the export, for payroll and the admin. Each call is one
-- download and writes one audit row.
create or replace function rentals.payroll_export(p_period_id uuid)
returns table (
  employee_no text,
  full_name text,
  start_date date,
  end_date date,
  days_worked integer,
  regular_minutes integer,
  late_minutes integer,
  undertime_minutes integer,
  absences integer,
  overtime_ordinary_minutes integer,
  overtime_rest_day_minutes integer,
  overtime_regular_holiday_minutes integer,
  overtime_special_holiday_minutes integer,
  paid_leave_days integer,
  unpaid_leave_days integer,
  regular_holiday_minutes integer,
  special_holiday_minutes integer,
  pay_type text,
  rate_centavos bigint,
  compensation_effective_date date,
  adjustments jsonb
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_period rentals.pay_periods%rowtype;
begin
  if (select auth.uid()) is null or not (select rentals.has_hr_role('payroll')) then
    raise exception 'Only payroll or the admin downloads the payroll export.' using errcode = '42501';
  end if;
  select * into v_period from rentals.pay_periods p where p.id = p_period_id;
  if not found then
    raise exception 'That pay period was not found.' using errcode = 'P0002';
  end if;
  if v_period.status <> 'locked' then
    raise exception 'The export exists once the pay period is locked.' using errcode = 'P0001';
  end if;
  perform rentals.audit_write(
    'pay_period.exported', 'pay_periods', v_period.id::text,
    null, jsonb_build_object('start_date', v_period.start_date, 'end_date', v_period.end_date)
  );
  return query
    select i.employee_no, i.full_name, v_period.start_date, v_period.end_date, i.days_worked, i.regular_minutes, i.late_minutes,
           i.undertime_minutes, i.absences, i.overtime_ordinary_minutes, i.overtime_rest_day_minutes, i.overtime_regular_holiday_minutes,
           i.overtime_special_holiday_minutes, i.paid_leave_days, i.unpaid_leave_days, i.regular_holiday_minutes, i.special_holiday_minutes,
           i.pay_type, i.rate_centavos, i.compensation_effective_date, i.adjustments
    from rentals.payroll_inputs i
    where i.pay_period_id = v_period.id
    order by i.full_name, i.employee_id;
end
$$;

revoke all on function rentals.lock_pay_period(uuid) from public, anon;
revoke all on function rentals.payroll_export(uuid) from public, anon;
grant execute on function rentals.lock_pay_period(uuid) to authenticated;
grant execute on function rentals.payroll_export(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Row policies. Reads only: every write goes through the functions above.
-- ---------------------------------------------------------------------------

alter table rentals.pay_periods enable row level security;
revoke all on rentals.pay_periods from public, anon, authenticated;
grant select on rentals.pay_periods to authenticated;
grant select, insert, update, delete on rentals.pay_periods to app_rentals;

drop policy if exists pay_periods_select_staff on rentals.pay_periods;
create policy pay_periods_select_staff on rentals.pay_periods
  for select to authenticated
  using ((select rentals.has_any_hr_role()) or (select rentals.my_employee_id()) is not null);

alter table rentals.payroll_adjustments enable row level security;
revoke all on rentals.payroll_adjustments from public, anon, authenticated;
grant select on rentals.payroll_adjustments to authenticated;
grant select, insert, delete on rentals.payroll_adjustments to app_rentals;

drop policy if exists payroll_adjustments_select_hr_office on rentals.payroll_adjustments;
create policy payroll_adjustments_select_hr_office on rentals.payroll_adjustments
  for select to authenticated
  using ((select rentals.is_hr_office()));

-- Rule 56: the rows carry pay rates. Payroll and the admin, nobody else.
alter table rentals.payroll_inputs enable row level security;
revoke all on rentals.payroll_inputs from public, anon, authenticated;
grant select on rentals.payroll_inputs to authenticated;
grant select, insert on rentals.payroll_inputs to app_rentals;

drop policy if exists payroll_inputs_select_payroll on rentals.payroll_inputs;
create policy payroll_inputs_select_payroll on rentals.payroll_inputs
  for select to authenticated
  using ((select rentals.has_hr_role('payroll')));
