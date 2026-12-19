-- Triple R Rentals · build step 22 · KPI functions, occupancy snapshot,
-- definitions, targets. SPEC §5.8 (rules 70, 71, 75, 76, 78, 81).
--
--   rule 70  each KPI is computed by exactly one function: one database
--            function here (rentals.kpi_<key>), asked by one function in
--            lib/kpi/. Screens, reports, alerts and emails call that.
--   rule 71  one occupancy_daily row per unit and bed per Manila day, written
--            by the scheduled route. Occupancy over a period is computed from
--            these rows, so it does not change when history is looked at later.
--   rule 75  the 22 KPIs
--   rule 76  a target is a row: KPI, a property or all, a value, an effective
--            month. A changed target is a new row; the old one stays.
--   rule 78  changes to targets are written to audit_log
--   rule 81  money KPIs are for the admin and office staff; HR KPIs for hr,
--            payroll and the admin only
--
-- Who sees which KPI (the `audience` of a definition), enforced by
-- rentals.kpi_values() and by the row policies:
--   money          office staff and the admin
--   money_payroll  the admin, and office staff who are also the payroll
--                  officer. Net operating income is here: it subtracts payroll
--                  cost, which office staff may not read (0021), and showing
--                  it beside the other expenses would give that figure away.
--   hr             hr, payroll and the admin
--   payroll        payroll and the admin (payroll cost ratio)
-- Office staff get "expenses by category" without the payroll category.
--
-- Choices made where the spec is silent (listed in the build report):
--   * A place is a unit rented whole, or a bed. It is "on offer" on a day
--     when its status is not draft or inactive, and "occupied" when its
--     status is occupied or notice (a lease is active on it).
--   * Until the scheduled route has written today's snapshot, today is read
--     from the live statuses, so a period that includes today is never
--     missing its last day. Days the route missed (up to 31) are filled in
--     from the status log the next time it runs.
--   * Rent collected is money received in the period (by the day it was
--     paid) that was applied to rent charges, less refunds of it. Money taken
--     out of a security deposit is not counted. Rent billed is the rent
--     charges due in the period. Collection rate is the one over the other,
--     so it can pass 100% when tenants pay early or catch up.
--   * Arrears, deposit liability, open blocking tickets and headcount are
--     figures "as of" a day: the last day of the period, or today if the
--     period has not ended. A charge that is void today is left out of past
--     arrears as well.
--   * Net operating income = rent collected - every expense that is not void.
--   * Revenue per available unit = rent collected / the average number of
--     places on offer per recorded day.
--   * Days to rent runs from the day a place became available (after it was
--     last occupied, under maintenance, a draft or inactive) to the day its
--     lease was activated.
--   * Attendance rate = scheduled days attended / scheduled days that have
--     come, leave days left out. Late rate = attended days that began late /
--     attended days. Overtime is the counted overtime of rule 62.
--   * Payroll cost ratio = payroll expenses / rent collected.

-- ---------------------------------------------------------------------------
-- Rule 71: occupancy_daily. Never edited.
-- ---------------------------------------------------------------------------

create table if not exists rentals.occupancy_daily (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  unit_id uuid,
  bed_id uuid,
  property_id uuid not null,
  status text not null
    constraint occupancy_daily_status_check
    check (status in ('draft', 'available', 'reserved', 'occupied', 'notice', 'maintenance', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),  -- by convention; never changes
  constraint occupancy_daily_one_target check (num_nonnulls(unit_id, bed_id) = 1)
);

create unique index if not exists occupancy_daily_unit_day on rentals.occupancy_daily (unit_id, day) where unit_id is not null;
create unique index if not exists occupancy_daily_bed_day on rentals.occupancy_daily (bed_id, day) where bed_id is not null;
create index if not exists occupancy_daily_day_idx on rentals.occupancy_daily (day, property_id);

drop trigger if exists occupancy_daily_append_only on rentals.occupancy_daily;
create trigger occupancy_daily_append_only
  before update or delete on rentals.occupancy_daily
  for each row execute function rentals.refuse_change();

drop trigger if exists occupancy_daily_no_truncate on rentals.occupancy_daily;
create trigger occupancy_daily_no_truncate
  before truncate on rentals.occupancy_daily
  for each statement execute function rentals.refuse_change();

alter table rentals.occupancy_daily enable row level security;
revoke all on rentals.occupancy_daily from public, anon, authenticated;
grant select on rentals.occupancy_daily to authenticated;
grant select, insert on rentals.occupancy_daily to app_rentals;

drop policy if exists occupancy_daily_select_office on rentals.occupancy_daily;
create policy occupancy_daily_select_office on rentals.occupancy_daily
  for select to authenticated
  using ((select rentals.is_staff()));

-- Scheduled job 9. Writes today's row for every place, and first fills in
-- the days missed since the last snapshot (31 at most) from the status log.
-- Running it again writes nothing: a place has one row per day.
create or replace function rentals.write_occupancy_snapshot()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := rentals.manila_today();
  v_last date;
  v_day date;
  v_rows integer;
  v_total integer := 0;
begin
  select max(o.day) into v_last from rentals.occupancy_daily o where o.day < v_today;
  if v_last is not null then
    v_day := greatest(v_last + 1, v_today - 31);
    while v_day < v_today loop
      insert into rentals.occupancy_daily (day, unit_id, bed_id, property_id, status)
      select v_day, pl.unit_id, pl.bed_id, pl.property_id, s.new_status
      from rentals.report_places() pl
      cross join lateral (
        select sl.new_status
        from rentals.status_log sl
        where ((pl.unit_id is not null and sl.unit_id = pl.unit_id) or (pl.bed_id is not null and sl.bed_id = pl.bed_id))
          and sl.created_at < ((v_day + 1)::timestamp at time zone 'Asia/Manila')
        order by sl.created_at desc, sl.id desc
        limit 1
      ) s
      on conflict do nothing;
      get diagnostics v_rows = row_count;
      v_total := v_total + v_rows;
      v_day := v_day + 1;
    end loop;
  end if;
  insert into rentals.occupancy_daily (day, unit_id, bed_id, property_id, status)
  select v_today, pl.unit_id, pl.bed_id, pl.property_id, pl.status
  from rentals.report_places() pl
  on conflict do nothing;
  get diagnostics v_rows = row_count;
  return v_total + v_rows;
end
$$;

-- Internal: the recorded days of a period, plus today from the live statuses
-- while today has no snapshot yet.
create or replace function rentals.occupancy_rows(p_from date, p_to date)
returns table (day date, unit_id uuid, bed_id uuid, property_id uuid, status text)
language sql
stable
security definer
set search_path = ''
as $$
  select o.day, o.unit_id, o.bed_id, o.property_id, o.status
  from rentals.occupancy_daily o
  where o.day between p_from and p_to
  union all
  select rentals.manila_today(), pl.unit_id, pl.bed_id, pl.property_id, pl.status
  from rentals.report_places() pl
  where rentals.manila_today() between p_from and p_to
    and not exists (select 1 from rentals.occupancy_daily o where o.day = rentals.manila_today())
$$;

-- Internal: place-days per property over a period.
create or replace function rentals.occupancy_summary(p_from date, p_to date, p_property_id uuid)
returns table (
  property_id uuid, property text, days_recorded integer, places integer, occupied integer, reserved integer,
  available integer, maintenance integer, not_offered integer
)
language sql
stable
security definer
set search_path = ''
as $$
  select r.property_id, coalesce(p.name, 'A removed property'),
         (count(distinct r.day))::integer,
         (count(*) filter (where r.status not in ('draft', 'inactive')))::integer,
         (count(*) filter (where r.status in ('occupied', 'notice')))::integer,
         (count(*) filter (where r.status = 'reserved'))::integer,
         (count(*) filter (where r.status = 'available'))::integer,
         (count(*) filter (where r.status = 'maintenance'))::integer,
         (count(*) filter (where r.status in ('draft', 'inactive')))::integer
  from rentals.occupancy_rows(p_from, p_to) r
  left join rentals.properties p on p.id = r.property_id
  where p_property_id is null or r.property_id = p_property_id
  group by r.property_id, p.name
$$;

create or replace function rentals.kpi_pct(p_part numeric, p_whole numeric)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select case when p_whole is null or p_whole = 0 or p_part is null then null else round(100.0 * p_part / p_whole, 1) end
$$;

-- The occupancy report over a period. The screen uses this one from now on;
-- rentals.report_occupancy of 0021 (today only) stays but is no longer asked.
-- Columns are place-days: for a single day they are the counts of places.
create or replace function rentals.report_occupancy_period(p_from date, p_to date, p_property_id uuid default null)
returns table (
  property text, days_recorded integer, places integer, occupied integer, reserved integer, available integer,
  maintenance integer, not_offered integer, occupancy_percent numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform rentals.report_guard();
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Choose the first and last day of the period.' using errcode = '22023';
  end if;
  return query
  select s.property, s.days_recorded, s.places, s.occupied, s.reserved, s.available, s.maintenance, s.not_offered,
         rentals.kpi_pct(s.occupied, s.places)
  from rentals.occupancy_summary(p_from, p_to, p_property_id) s
  order by s.property;
end
$$;

-- ---------------------------------------------------------------------------
-- Collections: the rows of the report, with the part of each payment that
-- went to rent. The report and the KPI "rent collected" both read this.
-- ---------------------------------------------------------------------------

create or replace function rentals.collections_rows(p_from date, p_to date, p_property_id uuid)
returns table (
  paid_on date, property text, place text, tenant text, method text, reference text,
  amount_centavos bigint, refunded_centavos bigint, net_centavos bigint, rent_centavos bigint
)
language sql
stable
security definer
set search_path = ''
as $$
  select x.day, pl.property, pl.place, coalesce(t.legal_name, ''), x.method, x.reference,
         x.amount_centavos, x.refunded_centavos, x.amount_centavos - x.refunded_centavos,
         coalesce((
           select sum(a.amount_centavos)
           from rentals.payment_allocations a
           join rentals.charges c on c.id = a.charge_id
           where a.payment_id = x.id and c.type = 'rent'
         ), 0)::bigint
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
  order by x.day, pl.property, pl.place, x.created_at
$$;

-- The collections report with the rent column. The screen uses this one from
-- now on; rentals.report_collections of 0021 stays but is no longer asked.
create or replace function rentals.report_collections_detail(p_from date, p_to date, p_property_id uuid default null)
returns table (
  paid_on date, property text, place text, tenant text, method text, reference text,
  amount_centavos bigint, refunded_centavos bigint, net_centavos bigint, rent_centavos bigint
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform rentals.report_guard();
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'Choose the first and last day of the period.' using errcode = '22023';
  end if;
  return query select * from rentals.collections_rows(p_from, p_to, p_property_id);
end
$$;

-- ---------------------------------------------------------------------------
-- kpi_definitions: the 22 KPIs of rule 75. Read-only for everyone.
-- ---------------------------------------------------------------------------

create table if not exists rentals.kpi_definitions (
  id uuid primary key default gen_random_uuid(),
  key text not null constraint kpi_definitions_key_unique unique,
  name text not null,
  category text not null
    constraint kpi_definitions_category_check check (category in ('occupancy', 'revenue', 'expenses', 'leads', 'maintenance', 'hr')),
  unit text not null constraint kpi_definitions_unit_check check (unit in ('percent', 'days', 'centavos', 'count', 'hours')),
  -- Which way is good: a target is met at or above it ('up') or at or below it ('down').
  direction text not null constraint kpi_definitions_direction_check check (direction in ('up', 'down')),
  timing text not null constraint kpi_definitions_timing_check check (timing in ('period', 'as_of')),
  audience text not null constraint kpi_definitions_audience_check check (audience in ('money', 'money_payroll', 'hr', 'payroll')),
  formula text not null,
  sort_order integer not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into rentals.kpi_definitions (key, name, category, unit, direction, timing, audience, sort_order, formula) values
  ('occupancy_rate', 'Occupancy rate', 'occupancy', 'percent', 'up', 'period', 'money', 10,
   'Occupied place-days divided by place-days on offer, from the daily occupancy record. A place is a unit rented whole, or a bed.'),
  ('vacant_days', 'Vacant days', 'occupancy', 'days', 'down', 'period', 'money', 20,
   'Place-days on offer that were not occupied (available, reserved or under maintenance).'),
  ('avg_days_to_rent', 'Average days to rent', 'occupancy', 'days', 'down', 'period', 'money', 30,
   'For leases activated in the period: days from the day the place became available to the day the lease was activated, averaged.'),
  ('rent_billed', 'Rent billed', 'revenue', 'centavos', 'up', 'period', 'money', 40,
   'Rent charges due in the period. Void charges are left out.'),
  ('rent_collected', 'Rent collected', 'revenue', 'centavos', 'up', 'period', 'money', 50,
   'Money received in the period that was applied to rent charges, less refunds of it. Money taken out of a security deposit is not counted.'),
  ('collection_rate', 'Collection rate', 'revenue', 'percent', 'up', 'period', 'money', 60,
   'Rent collected divided by rent billed. It can pass 100% when tenants pay early or catch up.'),
  ('arrears', 'Arrears', 'revenue', 'centavos', 'down', 'as_of', 'money', 70,
   'What is past its due date and unpaid, as of the last day of the period (today, if the period has not ended), by how many days: 1 to 30, 31 to 60, 61 to 90, over 90.'),
  ('deposit_liability', 'Deposit liability', 'revenue', 'centavos', 'down', 'as_of', 'money', 80,
   'Security deposits held: received, less deductions and refunds, as of the last day of the period.'),
  ('revenue_per_available_unit', 'Revenue per available unit', 'revenue', 'centavos', 'up', 'period', 'money', 90,
   'Rent collected divided by the average number of places on offer per recorded day.'),
  ('expenses_by_category', 'Expenses by category', 'expenses', 'centavos', 'down', 'period', 'money', 100,
   'Expenses dated in the period, by category. Void expenses are left out. Payroll cost is included only for the admin and the payroll officer.'),
  ('net_operating_income', 'Net operating income', 'expenses', 'centavos', 'up', 'period', 'money_payroll', 110,
   'Rent collected less every expense dated in the period, payroll cost included.'),
  ('inquiry_to_viewing_rate', 'Inquiry to viewing rate', 'leads', 'percent', 'up', 'period', 'money', 120,
   'Of the inquiries received in the period, the share with a viewing that was not cancelled.'),
  ('viewing_to_application_rate', 'Viewing to application rate', 'leads', 'percent', 'up', 'period', 'money', 130,
   'Of the inquiries received in the period that had a viewing, the share that led to an application.'),
  ('application_to_lease_rate', 'Application to lease rate', 'leads', 'percent', 'up', 'period', 'money', 140,
   'Of the applications sent in the period, the share that became an active lease.'),
  ('avg_ticket_resolution_hours', 'Average ticket resolution time', 'maintenance', 'hours', 'down', 'period', 'money', 150,
   'For tickets resolved in the period: hours from opening to resolution, averaged.'),
  ('open_blocking_tickets', 'Open blocking tickets', 'maintenance', 'count', 'down', 'as_of', 'money', 160,
   'Blocking tickets still open as of the last day of the period.'),
  ('headcount', 'Headcount', 'hr', 'count', 'up', 'as_of', 'hr', 170,
   'Employees on the roll as of the last day of the period.'),
  ('attendance_rate', 'Attendance rate', 'hr', 'percent', 'up', 'period', 'hr', 180,
   'Scheduled days attended divided by scheduled days that have come. Days on approved leave are left out.'),
  ('late_rate', 'Late rate', 'hr', 'percent', 'down', 'period', 'hr', 190,
   'Attended scheduled days that began late (after the grace time) divided by attended scheduled days.'),
  ('leave_days_taken', 'Leave days taken', 'hr', 'days', 'down', 'period', 'hr', 200,
   'Days of approved leave that fall in the period.'),
  ('overtime_hours', 'Overtime hours', 'hr', 'hours', 'down', 'period', 'hr', 210,
   'Approved overtime that was worked, in hours.'),
  ('payroll_cost_ratio', 'Payroll cost ratio', 'hr', 'percent', 'down', 'period', 'payroll', 220,
   'Payroll expenses dated in the period divided by rent collected.')
on conflict (key) do update
  set name = excluded.name, category = excluded.category, unit = excluded.unit, direction = excluded.direction,
      timing = excluded.timing, audience = excluded.audience, sort_order = excluded.sort_order, formula = excluded.formula;

drop trigger if exists kpi_definitions_touch on rentals.kpi_definitions;
create trigger kpi_definitions_touch
  before update on rentals.kpi_definitions
  for each row execute function rentals.touch();

-- Rule 81: who may see a KPI of this audience.
create or replace function rentals.kpi_can_see(p_audience text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case p_audience
    when 'money' then coalesce((select rentals.is_staff()), false)
    when 'money_payroll' then coalesce((select rentals.is_staff()), false) and coalesce((select rentals.has_hr_role('payroll')), false)
    when 'hr' then coalesce((select rentals.has_hr_role('hr')), false) or coalesce((select rentals.has_hr_role('payroll')), false)
    when 'payroll' then coalesce((select rentals.has_hr_role('payroll')), false)
    else false
  end
$$;

create or replace function rentals.kpi_key_visible(p_key text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select rentals.kpi_can_see(d.audience) from rentals.kpi_definitions d where d.key = p_key), false)
$$;

alter table rentals.kpi_definitions enable row level security;
revoke all on rentals.kpi_definitions from public, anon, authenticated;
grant select on rentals.kpi_definitions to authenticated;
grant select, insert, update on rentals.kpi_definitions to app_rentals;

drop policy if exists kpi_definitions_select_audience on rentals.kpi_definitions;
create policy kpi_definitions_select_audience on rentals.kpi_definitions
  for select to authenticated
  using (rentals.kpi_can_see(audience));

-- ---------------------------------------------------------------------------
-- Rule 76: kpi_targets. Append-only; a changed target is a new row.
-- ---------------------------------------------------------------------------

create table if not exists rentals.kpi_targets (
  id uuid primary key default gen_random_uuid(),
  kpi_key text not null references rentals.kpi_definitions (key) on delete restrict,
  -- Null: all properties together.
  property_id uuid references rentals.properties (id) on delete restrict,
  effective_month date not null constraint kpi_targets_month_check check (extract(day from effective_month) = 1),
  -- In the unit of the KPI (centavos for money). Null: no target from this month on.
  value numeric(18, 2) constraint kpi_targets_value_check check (value between -1000000000000000 and 1000000000000000),
  note text not null default '' constraint kpi_targets_note_length check (char_length(note) <= 300),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()  -- by convention; never changes
);

create index if not exists kpi_targets_lookup_idx on rentals.kpi_targets (kpi_key, property_id, effective_month desc, created_at desc);

drop trigger if exists kpi_targets_append_only on rentals.kpi_targets;
create trigger kpi_targets_append_only
  before update or delete on rentals.kpi_targets
  for each row execute function rentals.refuse_change();

drop trigger if exists kpi_targets_no_truncate on rentals.kpi_targets;
create trigger kpi_targets_no_truncate
  before truncate on rentals.kpi_targets
  for each statement execute function rentals.refuse_change();

alter table rentals.kpi_targets enable row level security;
revoke all on rentals.kpi_targets from public, anon, authenticated;
grant select on rentals.kpi_targets to authenticated;
grant select, insert on rentals.kpi_targets to app_rentals;

drop policy if exists kpi_targets_select_audience on rentals.kpi_targets;
create policy kpi_targets_select_audience on rentals.kpi_targets
  for select to authenticated
  using (rentals.kpi_key_visible(kpi_key));

-- Internal: the target in force for a KPI and a property (or all) on a day:
-- the newest row whose month has begun by then.
create or replace function rentals.kpi_target_for(p_key text, p_property_id uuid, p_day date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select t.value
  from rentals.kpi_targets t
  where t.kpi_key = p_key and t.property_id is not distinct from p_property_id and t.effective_month <= p_day
  order by t.effective_month desc, t.created_at desc, t.id desc
  limit 1
$$;

-- Rules 76 and 78: the admin sets a target. Always a new row; audited.
create or replace function rentals.set_kpi_target(
  p_key text,
  p_property_id uuid,
  p_effective_month date,
  p_value numeric,
  p_note text default ''
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_month date := date_trunc('month', p_effective_month)::date;
  v_note text := btrim(coalesce(p_note, ''));
  v_unit text;
  v_before numeric;
  v_id uuid;
begin
  if v_uid is null or not (select rentals.is_admin()) then
    raise exception 'Only the admin sets KPI targets.' using errcode = '42501';
  end if;
  select d.unit into v_unit from rentals.kpi_definitions d where d.key = p_key;
  if not found then
    raise exception 'Choose a KPI.' using errcode = '22023';
  end if;
  if p_effective_month is null or v_month < date '2000-01-01' or v_month > date '2100-01-01' then
    raise exception 'Choose the month the target starts.' using errcode = 'P0001';
  end if;
  if p_property_id is not null and not exists (select 1 from rentals.properties p where p.id = p_property_id) then
    raise exception 'That property was not found.' using errcode = 'P0002';
  end if;
  if p_value is not null and (p_value < -1000000000000000 or p_value > 1000000000000000) then
    raise exception 'That target is out of range.' using errcode = 'P0001';
  end if;
  if p_value is not null and v_unit = 'percent' and (p_value < 0 or p_value > 1000) then
    raise exception 'A percent target is from 0 to 1000.' using errcode = 'P0001';
  end if;
  if p_value is not null and v_unit in ('days', 'count', 'hours') and p_value < 0 then
    raise exception 'This target cannot be negative.' using errcode = 'P0001';
  end if;
  if char_length(v_note) > 300 then
    raise exception 'Keep the note to 300 characters or fewer.' using errcode = 'P0001';
  end if;
  v_before := rentals.kpi_target_for(p_key, p_property_id, v_month);
  insert into rentals.kpi_targets (kpi_key, property_id, effective_month, value, note, created_by)
  values (p_key, p_property_id, v_month, round(p_value, 2), v_note, v_uid)
  returning id into v_id;
  perform rentals.audit_write(
    'kpi_target.set', 'kpi_targets', v_id::text,
    jsonb_build_object('value', v_before),
    jsonb_build_object('kpi_key', p_key, 'property_id', p_property_id, 'effective_month', v_month, 'value', round(p_value, 2)),
    nullif(v_note, '')
  );
  return v_id;
end
$$;

-- ---------------------------------------------------------------------------
-- Rule 75: one function per KPI. Internal: no permission check here; people
-- reach them only through rentals.kpi_values(), the scheduled route through
-- rentals.kpi_compute(). Each answers {"value": number or null, "detail": {…}}.
-- ---------------------------------------------------------------------------

create or replace function rentals.kpi_occupancy_rate(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'value', rentals.kpi_pct(sum(s.occupied), sum(s.places)),
    'detail', jsonb_build_object(
      'occupied_days', coalesce(sum(s.occupied), 0), 'offered_days', coalesce(sum(s.places), 0),
      'days_recorded', (select count(distinct r.day) from rentals.occupancy_rows(p_from, p_to) r)))
  from rentals.occupancy_summary(p_from, p_to, p_property_id) s
$$;

create or replace function rentals.kpi_vacant_days(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'value', case when count(*) = 0 then null else sum(s.places - s.occupied) end,
    'detail', jsonb_build_object('offered_days', coalesce(sum(s.places), 0), 'occupied_days', coalesce(sum(s.occupied), 0)))
  from rentals.occupancy_summary(p_from, p_to, p_property_id) s
$$;

create or replace function rentals.kpi_avg_days_to_rent(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('value', round(avg(x.days), 1), 'detail', jsonb_build_object('leases', count(*)))
  from (
    select (l.activated_at at time zone 'Asia/Manila')::date - (s.since at time zone 'Asia/Manila')::date as days
    from rentals.leases l
    cross join lateral (
      select min(sl.created_at) as since
      from rentals.status_log sl
      where ((l.unit_id is not null and sl.unit_id = l.unit_id) or (l.bed_id is not null and sl.bed_id = l.bed_id))
        and sl.new_status = 'available' and sl.created_at < l.activated_at
        and sl.created_at > coalesce((
          select max(b.created_at) from rentals.status_log b
          where ((l.unit_id is not null and b.unit_id = l.unit_id) or (l.bed_id is not null and b.bed_id = l.bed_id))
            and b.new_status not in ('available', 'reserved') and b.created_at < l.activated_at
        ), '-infinity'::timestamptz)
    ) s
    where l.activated_at is not null and s.since is not null
      and (l.activated_at at time zone 'Asia/Manila')::date between p_from and p_to
      and (p_property_id is null or rentals.place_property(l.unit_id, l.bed_id) = p_property_id)
  ) x
$$;

create or replace function rentals.kpi_rent_billed(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('value', coalesce(sum(c.amount_centavos), 0), 'detail', jsonb_build_object('charges', count(*)))
  from rentals.charges c
  join rentals.leases l on l.id = c.lease_id
  where c.type = 'rent' and c.status <> 'void' and c.due_date between p_from and p_to
    and (p_property_id is null or rentals.place_property(l.unit_id, l.bed_id) = p_property_id)
$$;

create or replace function rentals.kpi_rent_collected(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('value', coalesce(sum(r.rent_centavos), 0), 'detail', jsonb_build_object('payments', count(*) filter (where r.rent_centavos <> 0)))
  from rentals.collections_rows(p_from, p_to, p_property_id) r
$$;

create or replace function rentals.kpi_collection_rate(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'value', rentals.kpi_pct(v.collected, v.billed),
    'detail', jsonb_build_object('rent_collected', v.collected, 'rent_billed', v.billed))
  from (
    select (rentals.kpi_rent_collected(p_from, p_to, p_property_id) ->> 'value')::numeric as collected,
           (rentals.kpi_rent_billed(p_from, p_to, p_property_id) ->> 'value')::numeric as billed
  ) v
$$;

create or replace function rentals.kpi_arrears(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  with a as (select least(p_to, rentals.manila_today()) as day),
  open as (
    select (select day from a) - c.due_date as age,
           c.amount_centavos - coalesce((
             select sum(pa.amount_centavos) from rentals.payment_allocations pa
             where pa.charge_id = c.id and (pa.created_at at time zone 'Asia/Manila')::date <= (select day from a)
           ), 0) as due
    from rentals.charges c
    join rentals.leases l on l.id = c.lease_id
    where c.status <> 'void' and c.due_date < (select day from a)
      and (c.created_at at time zone 'Asia/Manila')::date <= (select day from a)
      and (p_property_id is null or rentals.place_property(l.unit_id, l.bed_id) = p_property_id)
  )
  select jsonb_build_object(
    'value', coalesce(sum(o.due) filter (where o.due > 0), 0),
    'detail', jsonb_build_object(
      'as_of', (select day from a),
      'days_1_30', coalesce(sum(o.due) filter (where o.due > 0 and o.age between 1 and 30), 0),
      'days_31_60', coalesce(sum(o.due) filter (where o.due > 0 and o.age between 31 and 60), 0),
      'days_61_90', coalesce(sum(o.due) filter (where o.due > 0 and o.age between 61 and 90), 0),
      'over_90', coalesce(sum(o.due) filter (where o.due > 0 and o.age > 90), 0)))
  from open o
$$;

create or replace function rentals.kpi_deposit_liability(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'value', coalesce(sum(case when d.type = 'received' then d.amount_centavos else -d.amount_centavos end), 0),
    'detail', jsonb_build_object('as_of', least(p_to, rentals.manila_today())))
  from rentals.deposit_transactions d
  join rentals.leases l on l.id = d.lease_id
  where (d.created_at at time zone 'Asia/Manila')::date <= least(p_to, rentals.manila_today())
    and (p_property_id is null or rentals.place_property(l.unit_id, l.bed_id) = p_property_id)
$$;

create or replace function rentals.kpi_revenue_per_available_unit(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'value', case when v.offered = 0 or v.days = 0 then null else round(v.collected * v.days / v.offered) end,
    'detail', jsonb_build_object('rent_collected', v.collected, 'offered_days', v.offered, 'days_recorded', v.days))
  from (
    select (rentals.kpi_rent_collected(p_from, p_to, p_property_id) ->> 'value')::numeric as collected,
           (o.j -> 'detail' ->> 'offered_days')::numeric as offered,
           (o.j -> 'detail' ->> 'days_recorded')::numeric as days
    from (select rentals.kpi_occupancy_rate(p_from, p_to, p_property_id) as j) o
  ) v
$$;

-- p_with_payroll: whether the caller may read payroll cost (0021).
create or replace function rentals.kpi_expenses_by_category(p_from date, p_to date, p_property_id uuid, p_with_payroll boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'value', coalesce(sum(g.total), 0),
    'detail', jsonb_build_object(
      'by_category', coalesce(jsonb_object_agg(g.category, g.total) filter (where g.category is not null), '{}'::jsonb),
      'payroll_included', coalesce(p_with_payroll, false)))
  from (
    select e.category, sum(e.amount_centavos) as total
    from rentals.expenses e
    where e.status = 'active' and e.expense_date between p_from and p_to
      and (p_property_id is null or e.property_id = p_property_id)
      and (coalesce(p_with_payroll, false) or e.category <> 'payroll')
    group by e.category
  ) g
$$;

create or replace function rentals.kpi_net_operating_income(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('value', v.collected - v.spent, 'detail', jsonb_build_object('rent_collected', v.collected, 'expenses', v.spent))
  from (
    select (rentals.kpi_rent_collected(p_from, p_to, p_property_id) ->> 'value')::numeric as collected,
           (rentals.kpi_expenses_by_category(p_from, p_to, p_property_id, true) ->> 'value')::numeric as spent
  ) v
$$;

create or replace function rentals.kpi_inquiry_to_viewing_rate(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'value', rentals.kpi_pct(count(*) filter (where i.viewed), count(*)),
    'detail', jsonb_build_object('inquiries', count(*), 'with_viewing', count(*) filter (where i.viewed)))
  from (
    select exists (select 1 from rentals.viewings v where v.inquiry_id = q.id and v.status <> 'cancelled') as viewed
    from rentals.inquiries q
    where (q.created_at at time zone 'Asia/Manila')::date between p_from and p_to
      and (p_property_id is null or rentals.place_property(q.unit_id, q.bed_id) = p_property_id)
  ) i
$$;

create or replace function rentals.kpi_viewing_to_application_rate(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'value', rentals.kpi_pct(count(*) filter (where i.applied), count(*)),
    'detail', jsonb_build_object('with_viewing', count(*), 'with_application', count(*) filter (where i.applied)))
  from (
    select exists (select 1 from rentals.applications ap where ap.inquiry_id = q.id) as applied
    from rentals.inquiries q
    where (q.created_at at time zone 'Asia/Manila')::date between p_from and p_to
      and exists (select 1 from rentals.viewings v where v.inquiry_id = q.id and v.status <> 'cancelled')
      and (p_property_id is null or rentals.place_property(q.unit_id, q.bed_id) = p_property_id)
  ) i
$$;

create or replace function rentals.kpi_application_to_lease_rate(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'value', rentals.kpi_pct(count(*) filter (where i.leased), count(*)),
    'detail', jsonb_build_object('applications', count(*), 'with_lease', count(*) filter (where i.leased)))
  from (
    select exists (select 1 from rentals.leases l where l.application_id = ap.id and l.status in ('active', 'ended')) as leased
    from rentals.applications ap
    where (ap.created_at at time zone 'Asia/Manila')::date between p_from and p_to
      and (p_property_id is null or rentals.place_property(ap.unit_id, ap.bed_id) = p_property_id)
  ) i
$$;

create or replace function rentals.kpi_avg_ticket_resolution_hours(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'value', round((avg(extract(epoch from (t.closed_at - t.created_at))) / 3600)::numeric, 1),
    'detail', jsonb_build_object('tickets', count(*)))
  from rentals.maintenance_tickets t
  where t.status = 'resolved' and (t.closed_at at time zone 'Asia/Manila')::date between p_from and p_to
    and (p_property_id is null or t.property_id = p_property_id)
$$;

create or replace function rentals.kpi_open_blocking_tickets(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('value', count(*), 'detail', jsonb_build_object('as_of', least(p_to, rentals.manila_today())))
  from rentals.maintenance_tickets t
  where t.is_blocking
    and (t.created_at at time zone 'Asia/Manila')::date <= least(p_to, rentals.manila_today())
    and (t.closed_at is null or (t.closed_at at time zone 'Asia/Manila')::date > least(p_to, rentals.manila_today()))
    and (p_property_id is null or t.property_id = p_property_id)
$$;

create or replace function rentals.kpi_headcount(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('value', count(*), 'detail', jsonb_build_object('as_of', least(p_to, rentals.manila_today())))
  from rentals.employees e
  where coalesce(e.hired_on, (e.created_at at time zone 'Asia/Manila')::date) <= least(p_to, rentals.manila_today())
    and (e.ended_on is null or e.ended_on >= least(p_to, rentals.manila_today()))
    and (e.status = 'active' or e.ended_on is not null)
    and (p_property_id is null or e.property_id = p_property_id)
$$;

-- Internal: the attendance of every employee over a period, up to today.
create or replace function rentals.kpi_hr_days(p_from date, p_to date, p_property_id uuid)
returns table (scheduled_days bigint, present_days bigint, late_days bigint, overtime_minutes bigint)
language sql stable security definer set search_path = '' as $$
  select
    count(*) filter (where d.scheduled and not d.on_leave and (d.work_date < rentals.manila_today() or d.time_in is not null)),
    count(*) filter (where d.scheduled and not d.on_leave and d.time_in is not null),
    count(*) filter (where d.scheduled and not d.on_leave and d.time_in is not null and d.late_minutes > 0),
    coalesce(sum(d.overtime_minutes), 0)::bigint
  from rentals.employees e
  cross join lateral rentals.attendance_days(e.id, p_from, least(p_to, rentals.manila_today())) d
  where p_property_id is null or e.property_id = p_property_id
$$;

create or replace function rentals.kpi_attendance_rate(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'value', rentals.kpi_pct(h.present_days, h.scheduled_days),
    'detail', jsonb_build_object('attended_days', h.present_days, 'scheduled_days', h.scheduled_days))
  from rentals.kpi_hr_days(p_from, p_to, p_property_id) h
$$;

create or replace function rentals.kpi_late_rate(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'value', rentals.kpi_pct(h.late_days, h.present_days),
    'detail', jsonb_build_object('late_days', h.late_days, 'attended_days', h.present_days))
  from rentals.kpi_hr_days(p_from, p_to, p_property_id) h
$$;

create or replace function rentals.kpi_leave_days_taken(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('value', count(*), 'detail', jsonb_build_object('requests', count(distinct r.id)))
  from rentals.leave_requests r
  join rentals.employees e on e.id = r.employee_id
  cross join lateral unnest(r.leave_dates) as d(day)
  where r.status = 'approved' and d.day between p_from and p_to
    and (p_property_id is null or e.property_id = p_property_id)
$$;

create or replace function rentals.kpi_overtime_hours(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('value', round(h.overtime_minutes / 60.0, 1), 'detail', jsonb_build_object('overtime_minutes', h.overtime_minutes))
  from rentals.kpi_hr_days(p_from, p_to, p_property_id) h
$$;

create or replace function rentals.kpi_payroll_cost_ratio(p_from date, p_to date, p_property_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('value', rentals.kpi_pct(v.payroll, v.collected), 'detail', jsonb_build_object())
  from (
    select (rentals.kpi_rent_collected(p_from, p_to, p_property_id) ->> 'value')::numeric as collected,
           coalesce((
             select sum(e.amount_centavos) from rentals.expenses e
             where e.status = 'active' and e.category = 'payroll' and e.expense_date between p_from and p_to
               and (p_property_id is null or e.property_id = p_property_id)
           ), 0)::numeric as payroll
  ) v
$$;

-- Internal: the one door to the functions above. Used by rentals.kpi_values()
-- for people and by the scheduled route (alerts, weekly summary).
create or replace function rentals.kpi_compute(p_key text, p_from date, p_to date, p_property_id uuid, p_with_payroll boolean default false)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'Choose a period of at most a year.' using errcode = '22023';
  end if;
  return case p_key
    when 'occupancy_rate' then rentals.kpi_occupancy_rate(p_from, p_to, p_property_id)
    when 'vacant_days' then rentals.kpi_vacant_days(p_from, p_to, p_property_id)
    when 'avg_days_to_rent' then rentals.kpi_avg_days_to_rent(p_from, p_to, p_property_id)
    when 'rent_billed' then rentals.kpi_rent_billed(p_from, p_to, p_property_id)
    when 'rent_collected' then rentals.kpi_rent_collected(p_from, p_to, p_property_id)
    when 'collection_rate' then rentals.kpi_collection_rate(p_from, p_to, p_property_id)
    when 'arrears' then rentals.kpi_arrears(p_from, p_to, p_property_id)
    when 'deposit_liability' then rentals.kpi_deposit_liability(p_from, p_to, p_property_id)
    when 'revenue_per_available_unit' then rentals.kpi_revenue_per_available_unit(p_from, p_to, p_property_id)
    when 'expenses_by_category' then rentals.kpi_expenses_by_category(p_from, p_to, p_property_id, p_with_payroll)
    when 'net_operating_income' then rentals.kpi_net_operating_income(p_from, p_to, p_property_id)
    when 'inquiry_to_viewing_rate' then rentals.kpi_inquiry_to_viewing_rate(p_from, p_to, p_property_id)
    when 'viewing_to_application_rate' then rentals.kpi_viewing_to_application_rate(p_from, p_to, p_property_id)
    when 'application_to_lease_rate' then rentals.kpi_application_to_lease_rate(p_from, p_to, p_property_id)
    when 'avg_ticket_resolution_hours' then rentals.kpi_avg_ticket_resolution_hours(p_from, p_to, p_property_id)
    when 'open_blocking_tickets' then rentals.kpi_open_blocking_tickets(p_from, p_to, p_property_id)
    when 'headcount' then rentals.kpi_headcount(p_from, p_to, p_property_id)
    when 'attendance_rate' then rentals.kpi_attendance_rate(p_from, p_to, p_property_id)
    when 'late_rate' then rentals.kpi_late_rate(p_from, p_to, p_property_id)
    when 'leave_days_taken' then rentals.kpi_leave_days_taken(p_from, p_to, p_property_id)
    when 'overtime_hours' then rentals.kpi_overtime_hours(p_from, p_to, p_property_id)
    when 'payroll_cost_ratio' then rentals.kpi_payroll_cost_ratio(p_from, p_to, p_property_id)
  end;
end
$$;

-- Rule 81: what a signed-in person may ask. `p_requests` is a list of
-- {"key", "from", "to"}; the answer has one item per request, in order, with
-- the value, its detail and the target in force. A KPI that is not for the
-- caller's role refuses the whole call.
create or replace function rentals.kpi_values(p_requests jsonb, p_property_id uuid default null)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_item jsonb;
  v_key text;
  v_audience text;
  v_from date;
  v_to date;
  v_with_payroll boolean := coalesce((select rentals.has_hr_role('payroll')), false);
  v_answer jsonb;
  v_out jsonb := '[]'::jsonb;
begin
  if (select auth.uid()) is null then
    raise exception 'Sign in first.' using errcode = '42501';
  end if;
  if p_requests is null or jsonb_typeof(p_requests) <> 'array' or jsonb_array_length(p_requests) > 300 then
    raise exception 'Ask for a list of at most 300 figures.' using errcode = '22023';
  end if;
  if p_property_id is not null and not exists (select 1 from rentals.properties p where p.id = p_property_id) then
    raise exception 'That property was not found.' using errcode = 'P0002';
  end if;
  for v_item in select e.value from jsonb_array_elements(p_requests) with ordinality as e(value, n) order by e.n loop
    v_key := v_item ->> 'key';
    select d.audience into v_audience from rentals.kpi_definitions d where d.key = v_key;
    if not found then
      raise exception 'There is no such KPI.' using errcode = '22023';
    end if;
    if not rentals.kpi_can_see(v_audience) then
      raise exception 'This KPI is not for your role.' using errcode = '42501';
    end if;
    begin
      v_from := (v_item ->> 'from')::date;
      v_to := (v_item ->> 'to')::date;
    exception when others then
      raise exception 'Choose a period of at most a year.' using errcode = '22023';
    end;
    v_answer := rentals.kpi_compute(v_key, v_from, v_to, p_property_id, v_with_payroll);
    v_out := v_out || jsonb_build_array(v_answer || jsonb_build_object(
      'key', v_key, 'from', v_from, 'to', v_to, 'target', rentals.kpi_target_for(v_key, p_property_id, v_to)));
  end loop;
  return v_out;
end
$$;

-- Nothing here is callable by a visitor; people get only the few named below.
do $$
declare
  item record;
begin
  for item in
    select p.oid::regprocedure::text as name
    from pg_proc p
    where p.pronamespace = 'rentals'::regnamespace
      and (p.proname like 'kpi\_%' or p.proname in ('write_occupancy_snapshot', 'occupancy_rows', 'occupancy_summary', 'collections_rows', 'report_occupancy_period', 'report_collections_detail', 'set_kpi_target'))
  loop
    execute format('revoke all on function %s from public, anon, authenticated', item.name);
  end loop;
end
$$;

grant execute on function rentals.kpi_pct(numeric, numeric) to authenticated;
grant execute on function rentals.kpi_can_see(text) to authenticated;
grant execute on function rentals.kpi_key_visible(text) to authenticated;
grant execute on function rentals.kpi_values(jsonb, uuid) to authenticated;
grant execute on function rentals.set_kpi_target(text, uuid, date, numeric, text) to authenticated;
grant execute on function rentals.report_occupancy_period(date, date, uuid) to authenticated;
grant execute on function rentals.report_collections_detail(date, date, uuid) to authenticated;
