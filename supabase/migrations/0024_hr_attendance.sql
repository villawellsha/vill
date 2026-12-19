-- Triple R Rentals · build step 19 · shifts, schedules, holidays, attendance,
-- corrections, overtime. SPEC §5.7 (rules 57 to 62, 69), §6.4, §6.5, §8.3.
--
--   rule 57  a shift has a start, an end and a break; a schedule assigns one
--            shift to one employee on one date; at most one schedule per
--            employee per date
--   rule 58  `holidays` lists regular and special days
--   rule 59  an employee clocks in and out on /staff; at most one open
--            attendance record; clock-in records time and, if the browser
--            allows, location
--   rule 60  an employee cannot edit attendance: they file a correction with
--            a reason, a supervisor or HR approves or declines it, and the
--            original times are kept
--   rule 61  late minutes, undertime minutes and absences are computed from
--            the schedule and attendance, never typed
--   rule 62  overtime counts only when a request for it was approved;
--            unapproved extra time is recorded but not counted
--   rule 69  an approved correction is written to audit_log
--
-- Who reads what (enforced here):
--   schedules, attendance, corrections, overtime
--       hr, payroll, admin: everyone's. A supervisor: their own and their
--       team's. An employee: their own. Nobody else.
--   shifts, holidays       anyone with an employee record or an HR role
--   hr_settings            anyone with an HR role
-- Every write goes through a function below; no signed-in role can write
-- any of these tables directly.
--
-- How a day is worked out (rule 61), in whole minutes, Manila time:
--   shift start  = the date + the shift's start time
--   shift end    = the date + the shift's end time, the next day when the end
--                  is not after the start (a night shift)
--   scheduled    = shift end - shift start - break
--   late         = time in - shift start, when positive; 0 when it is within
--                  the grace minutes of hr_settings; never more than scheduled
--   undertime    = shift end - time out, when positive; never more than
--                  scheduled - late
--   regular      = scheduled - late - undertime, on a scheduled day with both
--                  a time in and a time out
--   extra        = time out - shift end, when positive; on a day with no
--                  schedule, time out - time in
--   overtime     = the smaller of extra and the approved overtime request
--                  for that date (rule 62); 0 without an approved request
--   absent       = scheduled, the date has passed, no time in, and not on
--                  approved leave
-- "Time in" and "time out" are the clocked times, or the times of an
-- approved correction. The clocked times themselves are never changed.
--
-- Choices made where the spec is silent (listed in the build report):
--   * A schedule keeps a copy of its shift's times, so changing a shift later
--     does not change days already scheduled.
--   * One attendance record per employee per date. The date of a clock-in is
--     the date of the employee's schedule that starts within six hours of
--     it (so a night shift belongs to the day it starts), else today.
--   * Nobody decides their own correction or overtime request, except the admin.
--   * HR may file a correction or an overtime request on an employee's
--     behalf (a forgotten clock-out, a person without a login).
--   * hr_settings starts with: late_grace_minutes 0, record_location true.

-- ---------------------------------------------------------------------------
-- hr_settings
-- ---------------------------------------------------------------------------

create table if not exists rentals.hr_settings (
  id uuid primary key default gen_random_uuid(),
  key text not null constraint hr_settings_key_unique unique,
  value jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid
);

drop trigger if exists hr_settings_touch on rentals.hr_settings;
create trigger hr_settings_touch
  before update on rentals.hr_settings
  for each row execute function rentals.touch_actor();

insert into rentals.hr_settings (key, value) values
  ('late_grace_minutes', '0'::jsonb),    -- minutes after the shift start that are not counted as late
  ('record_location',    'true'::jsonb)  -- keep the location a browser gives with a clock-in or clock-out
on conflict (key) do nothing;

create or replace function rentals.hr_setting(p_key text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select s.value from rentals.hr_settings s where s.key = p_key
$$;

revoke all on function rentals.hr_setting(text) from public, anon, authenticated;

-- hr and the admin change HR settings. Only existing keys; a value keeps its
-- JSON type. Each change is one audit row (these are not personal data).
create or replace function rentals.set_hr_settings(p_values jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_key text;
  v_new jsonb;
  v_old jsonb;
  v_changed integer := 0;
begin
  if (select auth.uid()) is null or not (select rentals.has_hr_role('hr')) then
    raise exception 'Only HR changes HR settings.' using errcode = '42501';
  end if;
  if p_values is null or jsonb_typeof(p_values) <> 'object' then
    raise exception 'Settings must be sent as one object of key and value.' using errcode = '22023';
  end if;
  for v_key, v_new in select e.key, e.value from jsonb_each(p_values) as e order by e.key loop
    select s.value into v_old from rentals.hr_settings s where s.key = v_key for update;
    if not found then
      raise exception 'Unknown HR setting: %', v_key using errcode = '22023';
    end if;
    if jsonb_typeof(v_new) <> jsonb_typeof(v_old) then
      raise exception 'HR setting % has the wrong type.', v_key using errcode = '22023';
    end if;
    if jsonb_typeof(v_new) = 'number' and ((v_new #>> '{}')::numeric < 0 or (v_new #>> '{}')::numeric > 100000 or (v_new #>> '{}')::numeric <> trunc((v_new #>> '{}')::numeric)) then
      raise exception 'HR setting % must be a whole number that is not negative.', v_key using errcode = '22023';
    end if;
    if v_key = 'late_grace_minutes' and (v_new #>> '{}')::numeric > 120 then
      raise exception 'The grace time is at most 120 minutes.' using errcode = 'P0001';
    end if;
    if v_new is distinct from v_old then
      update rentals.hr_settings set value = v_new where key = v_key;
      perform rentals.audit_write('hr_settings.changed', 'hr_settings', v_key, jsonb_build_object('value', v_old), jsonb_build_object('value', v_new));
      v_changed := v_changed + 1;
    end if;
  end loop;
  return v_changed;
end
$$;

revoke all on function rentals.set_hr_settings(jsonb) from public, anon;
grant execute on function rentals.set_hr_settings(jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 57: shifts and schedules
-- ---------------------------------------------------------------------------

create table if not exists rentals.shifts (
  id uuid primary key default gen_random_uuid(),
  name text not null constraint shifts_name_check check (char_length(btrim(name)) between 2 and 80),
  start_time time not null,
  end_time time not null,  -- not after the start: the shift ends the next day
  break_minutes integer not null default 0 constraint shifts_break_check check (break_minutes between 0 and 600),
  active boolean not null default true,
  created_by uuid,
  updated_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists shifts_name_unique on rentals.shifts (lower(name));

drop trigger if exists shifts_touch on rentals.shifts;
create trigger shifts_touch
  before update on rentals.shifts
  for each row execute function rentals.touch_actor();

-- Minutes from start to end, less the break. The end is the next day when it is not after the start.
create or replace function rentals.shift_minutes(p_start time, p_end time, p_break integer)
returns integer
language sql
immutable
set search_path = ''
as $$
  select (extract(epoch from (p_end - p_start)) / 60)::integer
       + case when p_end <= p_start then 1440 else 0 end
       - coalesce(p_break, 0)
$$;

revoke all on function rentals.shift_minutes(time, time, integer) from public, anon;
grant execute on function rentals.shift_minutes(time, time, integer) to authenticated, app_rentals;

create or replace function rentals.save_shift(p_shift_id uuid, p_name text, p_start time, p_end time, p_break_minutes integer, p_active boolean default true)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_name text := btrim(coalesce(p_name, ''));
  v_id uuid := p_shift_id;
begin
  if v_uid is null or not (select rentals.has_hr_role('hr')) then
    raise exception 'Only HR changes shifts.' using errcode = '42501';
  end if;
  if char_length(v_name) < 2 or char_length(v_name) > 80 then
    raise exception 'Give the shift a name of 2 to 80 characters.' using errcode = 'P0001';
  end if;
  if p_start is null or p_end is null then
    raise exception 'Enter when the shift starts and ends.' using errcode = 'P0001';
  end if;
  if p_break_minutes is null or p_break_minutes < 0 or p_break_minutes > 600 then
    raise exception 'Enter the break in minutes, 0 or more.' using errcode = 'P0001';
  end if;
  if rentals.shift_minutes(p_start, p_end, p_break_minutes) <= 0 then
    raise exception 'The break is as long as the shift. Shorten the break or lengthen the shift.' using errcode = 'P0001';
  end if;
  if exists (select 1 from rentals.shifts s where lower(s.name) = lower(v_name) and s.id is distinct from v_id) then
    raise exception 'Another shift already has that name.' using errcode = 'P0001';
  end if;
  if v_id is null then
    insert into rentals.shifts (name, start_time, end_time, break_minutes, active, created_by, updated_by)
    values (v_name, p_start, p_end, p_break_minutes, coalesce(p_active, true), v_uid, v_uid)
    returning id into v_id;
  else
    update rentals.shifts s
    set name = v_name, start_time = p_start, end_time = p_end, break_minutes = p_break_minutes, active = coalesce(p_active, true)
    where s.id = v_id;
    if not found then
      raise exception 'That shift was not found.' using errcode = 'P0002';
    end if;
  end if;
  return v_id;
end
$$;

revoke all on function rentals.save_shift(uuid, text, time, time, integer, boolean) from public, anon;
grant execute on function rentals.save_shift(uuid, text, time, time, integer, boolean) to authenticated;

create table if not exists rentals.schedules (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references rentals.employees (id) on delete restrict,
  work_date date not null,
  shift_id uuid not null references rentals.shifts (id) on delete restrict,
  -- The shift as it was when this day was scheduled.
  start_time time not null,
  end_time time not null,
  break_minutes integer not null constraint schedules_break_check check (break_minutes between 0 and 600),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Rule 57: at most one schedule per employee per date.
  constraint schedules_one_per_day unique (employee_id, work_date)
);

create index if not exists schedules_date_idx on rentals.schedules (work_date);

drop trigger if exists schedules_touch on rentals.schedules;
create trigger schedules_touch
  before update on rentals.schedules
  for each row execute function rentals.touch();

-- Assigns one shift to one employee for every date from p_from to p_to, or
-- only on the weekdays given (1 = Monday … 7 = Sunday). A date that already
-- has a schedule gets the new shift. Returns how many days were set.
create or replace function rentals.set_schedule(p_employee_id uuid, p_from date, p_to date, p_shift_id uuid, p_weekdays integer[] default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_shift rentals.shifts%rowtype;
  v_count integer;
begin
  if v_uid is null or not (select rentals.has_hr_role('hr')) then
    raise exception 'Only HR sets schedules.' using errcode = '42501';
  end if;
  if not exists (select 1 from rentals.employees e where e.id = p_employee_id and e.status = 'active') then
    raise exception 'That employee was not found, or is inactive.' using errcode = 'P0002';
  end if;
  select * into v_shift from rentals.shifts s where s.id = p_shift_id and s.active;
  if not found then
    raise exception 'That shift was not found, or is no longer in use.' using errcode = 'P0002';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then
    raise exception 'Enter a first and a last date, at most three months apart.' using errcode = 'P0001';
  end if;
  if p_weekdays is not null and (cardinality(p_weekdays) = 0 or exists (select 1 from unnest(p_weekdays) as w where w is null or w < 1 or w > 7)) then
    raise exception 'Choose at least one day of the week.' using errcode = 'P0001';
  end if;
  insert into rentals.schedules (employee_id, work_date, shift_id, start_time, end_time, break_minutes, created_by)
  select p_employee_id, d::date, v_shift.id, v_shift.start_time, v_shift.end_time, v_shift.break_minutes, v_uid
  from generate_series(p_from::timestamp, p_to::timestamp, interval '1 day') as d
  where p_weekdays is null or extract(isodow from d)::integer = any (p_weekdays)
  on conflict (employee_id, work_date) do update
    set shift_id = excluded.shift_id, start_time = excluded.start_time, end_time = excluded.end_time,
        break_minutes = excluded.break_minutes, created_by = excluded.created_by;
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

-- Takes schedules away: those dates become days off.
create or replace function rentals.clear_schedule(p_employee_id uuid, p_from date, p_to date)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  if (select auth.uid()) is null or not (select rentals.has_hr_role('hr')) then
    raise exception 'Only HR sets schedules.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Enter a first and a last date.' using errcode = 'P0001';
  end if;
  delete from rentals.schedules s where s.employee_id = p_employee_id and s.work_date between p_from and p_to;
  get diagnostics v_count = row_count;
  return v_count;
end
$$;

revoke all on function rentals.set_schedule(uuid, date, date, uuid, integer[]) from public, anon;
revoke all on function rentals.clear_schedule(uuid, date, date) from public, anon;
grant execute on function rentals.set_schedule(uuid, date, date, uuid, integer[]) to authenticated;
grant execute on function rentals.clear_schedule(uuid, date, date) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 58: holidays
-- ---------------------------------------------------------------------------

create table if not exists rentals.holidays (
  id uuid primary key default gen_random_uuid(),
  holiday_date date not null constraint holidays_date_unique unique,
  name text not null constraint holidays_name_check check (char_length(btrim(name)) between 2 and 120),
  kind text not null constraint holidays_kind_check check (kind in ('regular', 'special')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists holidays_touch on rentals.holidays;
create trigger holidays_touch
  before update on rentals.holidays
  for each row execute function rentals.touch();

create or replace function rentals.save_holiday(p_date date, p_name text, p_kind text)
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
    raise exception 'Only HR changes the holidays.' using errcode = '42501';
  end if;
  if p_date is null then
    raise exception 'Enter the date of the holiday.' using errcode = 'P0001';
  end if;
  if char_length(v_name) < 2 or char_length(v_name) > 120 then
    raise exception 'Give the holiday a name of 2 to 120 characters.' using errcode = 'P0001';
  end if;
  if p_kind is null or p_kind not in ('regular', 'special') then
    raise exception 'Choose a regular or a special day.' using errcode = '22023';
  end if;
  insert into rentals.holidays (holiday_date, name, kind, created_by)
  values (p_date, v_name, p_kind, (select auth.uid()))
  on conflict (holiday_date) do update set name = excluded.name, kind = excluded.kind
  returning id into v_id;
  return v_id;
end
$$;

create or replace function rentals.remove_holiday(p_date date)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not (select rentals.has_hr_role('hr')) then
    raise exception 'Only HR changes the holidays.' using errcode = '42501';
  end if;
  delete from rentals.holidays h where h.holiday_date = p_date;
  if not found then
    raise exception 'There is no holiday on that date.' using errcode = 'P0002';
  end if;
end
$$;

revoke all on function rentals.save_holiday(date, text, text) from public, anon;
revoke all on function rentals.remove_holiday(date) from public, anon;
grant execute on function rentals.save_holiday(date, text, text) to authenticated;
grant execute on function rentals.remove_holiday(date) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 59: attendance
-- ---------------------------------------------------------------------------

create table if not exists rentals.attendance (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references rentals.employees (id) on delete restrict,
  work_date date not null,
  -- The clocked times. Set once, never changed (rule 60).
  clock_in timestamptz,
  clock_out timestamptz,
  clock_in_lat numeric(9, 6),
  clock_in_lng numeric(9, 6),
  clock_out_lat numeric(9, 6),
  clock_out_lng numeric(9, 6),
  -- The times that count: the clocked ones, or those of an approved correction.
  effective_in timestamptz,
  effective_out timestamptz,
  correction_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint attendance_one_per_day unique (employee_id, work_date),
  constraint attendance_clock_order check (clock_out is null or (clock_in is not null and clock_out >= clock_in)),
  constraint attendance_effective_order check (effective_out is null or (effective_in is not null and effective_out > effective_in)),
  constraint attendance_has_time check (effective_in is not null),
  constraint attendance_in_location check ((clock_in_lat is null) = (clock_in_lng is null) and clock_in_lat between -90 and 90 and clock_in_lng between -180 and 180),
  constraint attendance_out_location check ((clock_out_lat is null) = (clock_out_lng is null) and clock_out_lat between -90 and 90 and clock_out_lng between -180 and 180)
);

-- Rule 59: at most one open attendance record per employee.
create unique index if not exists attendance_one_open on rentals.attendance (employee_id) where effective_out is null;
create index if not exists attendance_date_idx on rentals.attendance (work_date);

drop trigger if exists attendance_touch on rentals.attendance;
create trigger attendance_touch
  before update on rentals.attendance
  for each row execute function rentals.touch();

-- Attendance changes only inside a rule; the clocked times are kept as they
-- were, on every connection; a record is never deleted.
create or replace function rentals.attendance_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'An attendance record is not deleted. File a correction instead.' using errcode = 'P0001';
  end if;
  if coalesce(current_setting('rentals.attendance_rule', true), '') <> 'on' then
    raise exception 'Attendance is changed only by clocking in and out, or by an approved correction.' using errcode = 'P0001';
  end if;
  if tg_op = 'UPDATE' then
    if new.employee_id <> old.employee_id or new.work_date <> old.work_date then
      raise exception 'An attendance record stays with its employee and its date.' using errcode = 'P0001';
    end if;
    if new.clock_in is distinct from old.clock_in
       or (old.clock_out is not null and new.clock_out is distinct from old.clock_out)
       or new.clock_in_lat is distinct from old.clock_in_lat or new.clock_in_lng is distinct from old.clock_in_lng
       or (old.clock_out is not null and (new.clock_out_lat is distinct from old.clock_out_lat or new.clock_out_lng is distinct from old.clock_out_lng)) then
      raise exception 'The clocked times are kept as they were. File a correction instead.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end
$$;

revoke all on function rentals.attendance_guard() from public, anon, authenticated;

drop trigger if exists attendance_guard on rentals.attendance;
create trigger attendance_guard
  before insert or update or delete on rentals.attendance
  for each row execute function rentals.attendance_guard();

-- Internal: a location, only when the setting keeps it and both numbers are sane.
create or replace function rentals.clock_location_ok(p_lat numeric, p_lng numeric)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(rentals.hr_setting('record_location') = 'true'::jsonb, false)
    and p_lat is not null and p_lng is not null
    and p_lat between -90 and 90 and p_lng between -180 and 180
$$;

revoke all on function rentals.clock_location_ok(numeric, numeric) from public, anon, authenticated;

-- Rule 59: clock in. The caller's own employee record, the time is now.
create or replace function rentals.clock_in(p_lat numeric default null, p_lng numeric default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee uuid := (select rentals.my_employee_id());
  v_today date := rentals.manila_today();
  v_date date;
  v_keep boolean := rentals.clock_location_ok(p_lat, p_lng);
  v_id uuid;
begin
  if (select auth.uid()) is null or v_employee is null then
    raise exception 'Your login is not linked to an employee record. Ask HR.' using errcode = '42501';
  end if;
  if not exists (select 1 from rentals.employees e where e.id = v_employee and e.status = 'active') then
    raise exception 'Your employee record is inactive. Ask HR.' using errcode = '42501';
  end if;
  -- One at a time per employee, so two taps cannot make two records.
  perform pg_advisory_xact_lock(hashtext('rentals.attendance.' || v_employee::text));
  if exists (select 1 from rentals.attendance a where a.employee_id = v_employee and a.effective_out is null) then
    raise exception 'You are already clocked in. Clock out first.' using errcode = 'P0001';
  end if;
  -- The day this belongs to: a schedule starting within six hours of now, else today.
  select s.work_date into v_date
  from rentals.schedules s
  where s.employee_id = v_employee
    and s.work_date between v_today - 1 and v_today + 1
    and not exists (select 1 from rentals.attendance a where a.employee_id = v_employee and a.work_date = s.work_date)
    and abs(extract(epoch from (now() - ((s.work_date + s.start_time) at time zone 'Asia/Manila')))) <= 21600
  order by abs(extract(epoch from (now() - ((s.work_date + s.start_time) at time zone 'Asia/Manila'))))
  limit 1;
  v_date := coalesce(v_date, v_today);
  if exists (select 1 from rentals.attendance a where a.employee_id = v_employee and a.work_date = v_date) then
    raise exception 'There is already an attendance record for that day. If it is wrong, file a correction.' using errcode = 'P0001';
  end if;
  perform set_config('rentals.attendance_rule', 'on', true);
  insert into rentals.attendance (employee_id, work_date, clock_in, effective_in, clock_in_lat, clock_in_lng)
  values (v_employee, v_date, now(), now(), case when v_keep then round(p_lat, 6) end, case when v_keep then round(p_lng, 6) end)
  returning id into v_id;
  perform set_config('rentals.attendance_rule', '', true);
  return v_id;
end
$$;

create or replace function rentals.clock_out(p_lat numeric default null, p_lng numeric default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee uuid := (select rentals.my_employee_id());
  v_keep boolean := rentals.clock_location_ok(p_lat, p_lng);
  v_row rentals.attendance%rowtype;
begin
  if (select auth.uid()) is null or v_employee is null then
    raise exception 'Your login is not linked to an employee record. Ask HR.' using errcode = '42501';
  end if;
  perform pg_advisory_xact_lock(hashtext('rentals.attendance.' || v_employee::text));
  select * into v_row from rentals.attendance a where a.employee_id = v_employee and a.effective_out is null for update;
  if not found then
    raise exception 'You are not clocked in.' using errcode = 'P0001';
  end if;
  if now() <= v_row.effective_in then
    raise exception 'Wait a moment, then clock out.' using errcode = 'P0001';
  end if;
  perform set_config('rentals.attendance_rule', 'on', true);
  update rentals.attendance a
  set clock_out = case when a.clock_in is not null then now() else a.clock_out end,
      effective_out = now(),
      clock_out_lat = case when v_keep and a.clock_in is not null then round(p_lat, 6) end,
      clock_out_lng = case when v_keep and a.clock_in is not null then round(p_lng, 6) end
  where a.id = v_row.id;
  perform set_config('rentals.attendance_rule', '', true);
  return v_row.id;
end
$$;

revoke all on function rentals.clock_in(numeric, numeric) from public, anon;
revoke all on function rentals.clock_out(numeric, numeric) from public, anon;
grant execute on function rentals.clock_in(numeric, numeric) to authenticated;
grant execute on function rentals.clock_out(numeric, numeric) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 60: corrections
-- ---------------------------------------------------------------------------

create table if not exists rentals.attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references rentals.employees (id) on delete restrict,
  work_date date not null,
  requested_in timestamptz not null,
  requested_out timestamptz not null,
  reason text not null constraint attendance_corrections_reason_check check (char_length(btrim(reason)) between 5 and 500),
  status text not null default 'pending' constraint attendance_corrections_status_check check (status in ('pending', 'approved', 'declined')),
  requested_by uuid,
  decided_by uuid,
  decided_at timestamptz,
  decision_note text not null default '' constraint attendance_corrections_note_length check (char_length(decision_note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint attendance_corrections_order check (requested_out > requested_in),
  constraint attendance_corrections_decided check ((status = 'pending') = (decided_at is null))
);

create unique index if not exists attendance_corrections_one_pending on rentals.attendance_corrections (employee_id, work_date) where status = 'pending';
create index if not exists attendance_corrections_status_idx on rentals.attendance_corrections (status, created_at);

drop trigger if exists attendance_corrections_touch on rentals.attendance_corrections;
create trigger attendance_corrections_touch
  before update on rentals.attendance_corrections
  for each row execute function rentals.touch();

-- Internal: who a request is for. An employee files for themself; HR may
-- file for anyone (p_employee_id). Answers the employee id or refuses.
create or replace function rentals.hr_request_subject(p_employee_id uuid)
returns uuid
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_mine uuid := (select rentals.my_employee_id());
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if p_employee_id is null or p_employee_id = v_mine then
    if v_mine is null then
      raise exception 'Your login is not linked to an employee record. Ask HR.' using errcode = '42501';
    end if;
    return v_mine;
  end if;
  if not (select rentals.has_hr_role('hr')) then
    raise exception 'You can file this for yourself only.' using errcode = '42501';
  end if;
  if not exists (select 1 from rentals.employees e where e.id = p_employee_id) then
    raise exception 'That employee was not found.' using errcode = 'P0002';
  end if;
  return p_employee_id;
end
$$;

-- Internal: may the caller decide a request of this employee? A supervisor
-- for their own team, HR for everyone; nobody their own, except the admin.
create or replace function rentals.hr_can_decide(p_employee_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null
    and ((select rentals.has_hr_role('hr')) or rentals.supervises(p_employee_id))
    and (p_employee_id is distinct from (select rentals.my_employee_id()) or (select rentals.is_admin()))
$$;

revoke all on function rentals.hr_request_subject(uuid) from public, anon, authenticated;
revoke all on function rentals.hr_can_decide(uuid) from public, anon;
grant execute on function rentals.hr_can_decide(uuid) to authenticated;

-- Rule 60: file a correction. The times are clock times on the work date,
-- Manila time; a time out that is not after the time in is the next day.
create or replace function rentals.request_correction(p_work_date date, p_time_in time, p_time_out time, p_reason text, p_employee_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee uuid := rentals.hr_request_subject(p_employee_id);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_in timestamptz;
  v_out timestamptz;
  v_id uuid;
begin
  if p_work_date is null or p_work_date > rentals.manila_today() or p_work_date < rentals.manila_today() - 366 then
    raise exception 'Enter the date worked. It cannot be in the future.' using errcode = 'P0001';
  end if;
  if p_time_in is null or p_time_out is null then
    raise exception 'Enter the time in and the time out.' using errcode = 'P0001';
  end if;
  if char_length(v_reason) < 5 or char_length(v_reason) > 500 then
    raise exception 'Say why the record is wrong, in 5 to 500 characters.' using errcode = 'P0001';
  end if;
  v_in := (p_work_date + p_time_in) at time zone 'Asia/Manila';
  v_out := (p_work_date + p_time_out + case when p_time_out <= p_time_in then interval '1 day' else interval '0' end) at time zone 'Asia/Manila';
  if v_out > now() then
    raise exception 'The time out has not happened yet.' using errcode = 'P0001';
  end if;
  if exists (select 1 from rentals.attendance_corrections c where c.employee_id = v_employee and c.work_date = p_work_date and c.status = 'pending') then
    raise exception 'A correction for that date is already waiting for a decision.' using errcode = 'P0001';
  end if;
  insert into rentals.attendance_corrections (employee_id, work_date, requested_in, requested_out, reason, requested_by)
  values (v_employee, p_work_date, v_in, v_out, v_reason, (select auth.uid()))
  returning id into v_id;
  return v_id;
end
$$;

-- Rule 60 and rule 69: approve or decline. Approving sets the times that
-- count; the clocked times stay. The audit row says whose record and which
-- date, not the times.
create or replace function rentals.decide_correction(p_correction_id uuid, p_approve boolean, p_note text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.attendance_corrections%rowtype;
  v_note text := btrim(coalesce(p_note, ''));
begin
  select * into v_row from rentals.attendance_corrections c where c.id = p_correction_id for update;
  -- A person who may not decide it is told the same as when it does not exist.
  if not found or not rentals.hr_can_decide(v_row.employee_id) then
    if found and v_row.employee_id = (select rentals.my_employee_id()) then
      raise exception 'You cannot decide your own request.' using errcode = '42501';
    end if;
    raise exception 'That correction could not be found.' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'This correction was already decided.' using errcode = 'P0001';
  end if;
  if p_approve is null then
    raise exception 'Choose approve or decline.' using errcode = '22023';
  end if;
  if char_length(v_note) > 500 or (not p_approve and char_length(v_note) < 3) then
    raise exception 'Say why it is declined, in 3 to 500 characters.' using errcode = 'P0001';
  end if;
  update rentals.attendance_corrections c
  set status = case when p_approve then 'approved' else 'declined' end, decided_by = (select auth.uid()), decided_at = now(), decision_note = v_note
  where c.id = p_correction_id;
  if not p_approve then
    return;
  end if;
  perform pg_advisory_xact_lock(hashtext('rentals.attendance.' || v_row.employee_id::text));
  perform set_config('rentals.attendance_rule', 'on', true);
  insert into rentals.attendance (employee_id, work_date, effective_in, effective_out, correction_id)
  values (v_row.employee_id, v_row.work_date, v_row.requested_in, v_row.requested_out, v_row.id)
  on conflict (employee_id, work_date) do update
    set effective_in = excluded.effective_in, effective_out = excluded.effective_out, correction_id = excluded.correction_id;
  perform set_config('rentals.attendance_rule', '', true);
  perform rentals.audit_write(
    'attendance_correction.approved', 'attendance_corrections', p_correction_id::text,
    null, jsonb_build_object('employee_id', v_row.employee_id, 'work_date', v_row.work_date)
  );
end
$$;

revoke all on function rentals.request_correction(date, time, time, text, uuid) from public, anon;
revoke all on function rentals.decide_correction(uuid, boolean, text) from public, anon;
grant execute on function rentals.request_correction(date, time, time, text, uuid) to authenticated;
grant execute on function rentals.decide_correction(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Rule 62: overtime requests
-- ---------------------------------------------------------------------------

create table if not exists rentals.overtime_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references rentals.employees (id) on delete restrict,
  work_date date not null,
  minutes integer not null constraint overtime_requests_minutes_check check (minutes between 1 and 960),
  reason text not null constraint overtime_requests_reason_check check (char_length(btrim(reason)) between 5 and 500),
  status text not null default 'pending' constraint overtime_requests_status_check check (status in ('pending', 'approved', 'declined')),
  requested_by uuid,
  decided_by uuid,
  decided_at timestamptz,
  decision_note text not null default '' constraint overtime_requests_note_length check (char_length(decision_note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint overtime_requests_decided check ((status = 'pending') = (decided_at is null))
);

-- One live request per employee per date.
create unique index if not exists overtime_requests_one_live on rentals.overtime_requests (employee_id, work_date) where status in ('pending', 'approved');
create index if not exists overtime_requests_status_idx on rentals.overtime_requests (status, created_at);

drop trigger if exists overtime_requests_touch on rentals.overtime_requests;
create trigger overtime_requests_touch
  before update on rentals.overtime_requests
  for each row execute function rentals.touch();

create or replace function rentals.request_overtime(p_work_date date, p_minutes integer, p_reason text, p_employee_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_employee uuid := rentals.hr_request_subject(p_employee_id);
  v_reason text := btrim(coalesce(p_reason, ''));
  v_id uuid;
begin
  if p_work_date is null or p_work_date > rentals.manila_today() + 31 or p_work_date < rentals.manila_today() - 62 then
    raise exception 'Enter the date of the overtime: up to a month ahead, or up to two months back.' using errcode = 'P0001';
  end if;
  if p_minutes is null or p_minutes < 1 or p_minutes > 960 then
    raise exception 'Enter how long the overtime is, from 1 minute to 16 hours.' using errcode = 'P0001';
  end if;
  if char_length(v_reason) < 5 or char_length(v_reason) > 500 then
    raise exception 'Say what the overtime is for, in 5 to 500 characters.' using errcode = 'P0001';
  end if;
  if exists (select 1 from rentals.overtime_requests o where o.employee_id = v_employee and o.work_date = p_work_date and o.status in ('pending', 'approved')) then
    raise exception 'There is already an overtime request for that date.' using errcode = 'P0001';
  end if;
  insert into rentals.overtime_requests (employee_id, work_date, minutes, reason, requested_by)
  values (v_employee, p_work_date, p_minutes, v_reason, (select auth.uid()))
  returning id into v_id;
  return v_id;
end
$$;

create or replace function rentals.decide_overtime(p_request_id uuid, p_approve boolean, p_note text default '')
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.overtime_requests%rowtype;
  v_note text := btrim(coalesce(p_note, ''));
begin
  select * into v_row from rentals.overtime_requests o where o.id = p_request_id for update;
  if not found or not rentals.hr_can_decide(v_row.employee_id) then
    if found and v_row.employee_id = (select rentals.my_employee_id()) then
      raise exception 'You cannot decide your own request.' using errcode = '42501';
    end if;
    raise exception 'That overtime request could not be found.' using errcode = 'P0002';
  end if;
  if v_row.status <> 'pending' then
    raise exception 'This overtime request was already decided.' using errcode = 'P0001';
  end if;
  if p_approve is null then
    raise exception 'Choose approve or decline.' using errcode = '22023';
  end if;
  if char_length(v_note) > 500 or (not p_approve and char_length(v_note) < 3) then
    raise exception 'Say why it is declined, in 3 to 500 characters.' using errcode = 'P0001';
  end if;
  update rentals.overtime_requests o
  set status = case when p_approve then 'approved' else 'declined' end, decided_by = (select auth.uid()), decided_at = now(), decision_note = v_note
  where o.id = p_request_id;
end
$$;

revoke all on function rentals.request_overtime(date, integer, text, uuid) from public, anon;
revoke all on function rentals.decide_overtime(uuid, boolean, text) from public, anon;
grant execute on function rentals.request_overtime(date, integer, text, uuid) to authenticated;
grant execute on function rentals.decide_overtime(uuid, boolean, text) to authenticated;

-- A decided request is final, and no request is deleted, on every connection.
create or replace function rentals.hr_request_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    raise exception 'A request is not deleted. It is declined instead.' using errcode = 'P0001';
  end if;
  if old.status <> 'pending' and tg_table_name in ('attendance_corrections', 'overtime_requests') then
    raise exception 'This request was already decided.' using errcode = 'P0001';
  end if;
  if new.employee_id <> old.employee_id or new.work_date <> old.work_date then
    raise exception 'A request stays with its employee and its date.' using errcode = 'P0001';
  end if;
  return new;
end
$$;

revoke all on function rentals.hr_request_guard() from public, anon, authenticated;

drop trigger if exists attendance_corrections_guard on rentals.attendance_corrections;
create trigger attendance_corrections_guard
  before update or delete on rentals.attendance_corrections
  for each row execute function rentals.hr_request_guard();

drop trigger if exists overtime_requests_guard on rentals.overtime_requests;
create trigger overtime_requests_guard
  before update or delete on rentals.overtime_requests
  for each row execute function rentals.hr_request_guard();

-- ---------------------------------------------------------------------------
-- Rules 61 and 62: what each day comes to. Computed, never typed.
-- ---------------------------------------------------------------------------

-- Internal: one row per date for one employee. No permission check: it is
-- called by attendance_summary() below and by the pay period rules.
-- `on_leave` and `leave_paid` are filled in by build step 20.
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
      coalesce((rentals.hr_setting('late_grace_minutes') #>> '{}')::integer, 0) as grace
    from days d
    left join rentals.schedules s on s.employee_id = p_employee_id and s.work_date = d.work_date
    left join rentals.attendance a on a.employee_id = p_employee_id and a.work_date = d.work_date
    left join rentals.holidays h on h.holiday_date = d.work_date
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
    u.scheduled and u.time_in is null and u.work_date < rentals.manila_today(),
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
    false,
    null::boolean
  from under u
  order by u.work_date
$$;

revoke all on function rentals.attendance_days(uuid, date, date) from public, anon, authenticated;

-- The same, for a person who may see this employee's attendance.
create or replace function rentals.attendance_summary(p_employee_id uuid, p_from date, p_to date)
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
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null or not rentals.can_see_employee(p_employee_id) then
    raise exception 'You cannot see that person''s attendance.' using errcode = '42501';
  end if;
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 92 then
    raise exception 'Choose a first and a last date, at most three months apart.' using errcode = 'P0001';
  end if;
  return query select * from rentals.attendance_days(p_employee_id, p_from, p_to);
end
$$;

revoke all on function rentals.attendance_summary(uuid, date, date) from public, anon;
grant execute on function rentals.attendance_summary(uuid, date, date) to authenticated;

-- What /staff needs to draw the clock: the caller's open record, today's
-- schedule, and whether a location is asked for. Null without an employee record.
create or replace function rentals.clock_state()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'employee_id', e.id,
    'active', e.status = 'active',
    'record_location', coalesce(rentals.hr_setting('record_location') = 'true'::jsonb, false),
    'open', (
      select jsonb_build_object('id', a.id, 'work_date', a.work_date, 'time_in', a.effective_in)
      from rentals.attendance a where a.employee_id = e.id and a.effective_out is null
    ),
    'today', (
      select jsonb_build_object('time_in', a.effective_in, 'time_out', a.effective_out)
      from rentals.attendance a where a.employee_id = e.id and a.work_date = rentals.manila_today()
    ),
    'schedule', (
      select jsonb_build_object('shift', sh.name, 'start_time', to_char(s.start_time, 'HH24:MI'), 'end_time', to_char(s.end_time, 'HH24:MI'), 'break_minutes', s.break_minutes)
      from rentals.schedules s join rentals.shifts sh on sh.id = s.shift_id
      where s.employee_id = e.id and s.work_date = rentals.manila_today()
    )
  )
  from rentals.employees e
  where e.profile_id = (select auth.uid())
$$;

revoke all on function rentals.clock_state() from public, anon;
grant execute on function rentals.clock_state() to authenticated;

-- ---------------------------------------------------------------------------
-- Row policies. Reads only: every write goes through the functions above.
-- ---------------------------------------------------------------------------

alter table rentals.hr_settings enable row level security;
revoke all on rentals.hr_settings from public, anon, authenticated;
grant select on rentals.hr_settings to authenticated;
grant select, insert, update on rentals.hr_settings to app_rentals;

drop policy if exists hr_settings_select_hr on rentals.hr_settings;
create policy hr_settings_select_hr on rentals.hr_settings
  for select to authenticated
  using ((select rentals.has_any_hr_role()));

alter table rentals.shifts enable row level security;
revoke all on rentals.shifts from public, anon, authenticated;
grant select on rentals.shifts to authenticated;
grant select, insert, update on rentals.shifts to app_rentals;

drop policy if exists shifts_select_staff on rentals.shifts;
create policy shifts_select_staff on rentals.shifts
  for select to authenticated
  using ((select rentals.has_any_hr_role()) or (select rentals.my_employee_id()) is not null);

alter table rentals.holidays enable row level security;
revoke all on rentals.holidays from public, anon, authenticated;
grant select on rentals.holidays to authenticated;
grant select, insert, update, delete on rentals.holidays to app_rentals;

drop policy if exists holidays_select_staff on rentals.holidays;
create policy holidays_select_staff on rentals.holidays
  for select to authenticated
  using ((select rentals.has_any_hr_role()) or (select rentals.my_employee_id()) is not null);

alter table rentals.schedules enable row level security;
revoke all on rentals.schedules from public, anon, authenticated;
grant select on rentals.schedules to authenticated;
grant select, insert, update, delete on rentals.schedules to app_rentals;

drop policy if exists schedules_select_allowed on rentals.schedules;
create policy schedules_select_allowed on rentals.schedules
  for select to authenticated
  using (rentals.can_see_employee(employee_id));

alter table rentals.attendance enable row level security;
revoke all on rentals.attendance from public, anon, authenticated;
grant select on rentals.attendance to authenticated;
grant select, insert, update on rentals.attendance to app_rentals;

drop policy if exists attendance_select_allowed on rentals.attendance;
create policy attendance_select_allowed on rentals.attendance
  for select to authenticated
  using (rentals.can_see_employee(employee_id));

alter table rentals.attendance_corrections enable row level security;
revoke all on rentals.attendance_corrections from public, anon, authenticated;
grant select on rentals.attendance_corrections to authenticated;
grant select, insert, update on rentals.attendance_corrections to app_rentals;

drop policy if exists attendance_corrections_select_allowed on rentals.attendance_corrections;
create policy attendance_corrections_select_allowed on rentals.attendance_corrections
  for select to authenticated
  using (rentals.can_see_employee(employee_id));

alter table rentals.overtime_requests enable row level security;
revoke all on rentals.overtime_requests from public, anon, authenticated;
grant select on rentals.overtime_requests to authenticated;
grant select, insert, update on rentals.overtime_requests to app_rentals;

drop policy if exists overtime_requests_select_allowed on rentals.overtime_requests;
create policy overtime_requests_select_allowed on rentals.overtime_requests
  for select to authenticated
  using (rentals.can_see_employee(employee_id));
