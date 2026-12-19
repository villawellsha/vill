-- Triple R Rentals · build step 23 · KPI dashboards, annotations, alerts,
-- weekly email. SPEC §5.8 (rules 77 to 81), §6.6, §8.3 (jobs 10 and 11).
--
--   rule 78  changes to kpi_settings are written to audit_log
--   rule 79  an alert fires when a KPI crosses its threshold; once per KPI
--            per period, not on every run
--   rule 80  the admin pins a dated note to the charts
--   rule 81  a weekly summary goes to the admins
--
-- Choices made where the spec is silent (listed in the build report):
--   * Alert levels are entered by the admin and start empty: with none set,
--     no alert ever fires. A level is "alert when below" and/or "alert when
--     above", in the unit of the KPI (centavos for money).
--   * The period of an alert is a calendar month. A KPI that is a total over
--     a period (occupancy rate, rent collected…) is checked on the last
--     completed month, so a month is not judged on its first days. A KPI that
--     is a figure on one day (arrears, deposit liability, open blocking
--     tickets, headcount) is checked as it stands today, once per month.
--   * Alerts are for all properties together.
--   * A fired alert is kept (kpi_alerts) and never changed; the alerts list
--     shows a person the alerts of the KPIs their role may see.
--   * A chart note is for all properties or for one. The admin can remove a
--     note; adding and removing are written to audit_log.
--   * kpi_settings starts with: alert_levels {} and weekly_summary true.

-- ---------------------------------------------------------------------------
-- kpi_settings
-- ---------------------------------------------------------------------------

create table if not exists rentals.kpi_settings (
  id uuid primary key default gen_random_uuid(),
  key text not null constraint kpi_settings_key_unique unique,
  value jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid,
  updated_by uuid
);

drop trigger if exists kpi_settings_touch on rentals.kpi_settings;
create trigger kpi_settings_touch
  before update on rentals.kpi_settings
  for each row execute function rentals.touch_actor();

insert into rentals.kpi_settings (key, value) values
  ('alert_levels',   '{}'::jsonb),   -- {"<kpi key>": {"below": n, "above": n}}; entered by the admin
  ('weekly_summary', 'true'::jsonb)  -- send the Monday summary to the admins
on conflict (key) do nothing;

alter table rentals.kpi_settings enable row level security;
revoke all on rentals.kpi_settings from public, anon, authenticated;
grant select on rentals.kpi_settings to authenticated;
grant select, insert, update on rentals.kpi_settings to app_rentals;

drop policy if exists kpi_settings_select_admin on rentals.kpi_settings;
create policy kpi_settings_select_admin on rentals.kpi_settings
  for select to authenticated
  using ((select rentals.is_admin()));

-- Rule 78: the admin switches the weekly summary on or off. Audited.
create or replace function rentals.set_kpi_weekly_summary(p_on boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_old jsonb;
begin
  if (select auth.uid()) is null or not (select rentals.is_admin()) then
    raise exception 'Only the admin changes KPI settings.' using errcode = '42501';
  end if;
  if p_on is null then
    raise exception 'Choose on or off.' using errcode = '22023';
  end if;
  select s.value into v_old from rentals.kpi_settings s where s.key = 'weekly_summary' for update;
  if v_old is distinct from to_jsonb(p_on) then
    update rentals.kpi_settings set value = to_jsonb(p_on) where key = 'weekly_summary';
    perform rentals.audit_write('kpi_settings.changed', 'kpi_settings', 'weekly_summary', jsonb_build_object('value', v_old), jsonb_build_object('value', p_on));
  end if;
end
$$;

-- Rules 78 and 79: the admin sets the alert level of one KPI. Both values
-- empty removes it. Audited.
create or replace function rentals.set_kpi_alert_level(p_key text, p_below numeric, p_above numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_unit text;
  v_all jsonb;
  v_old jsonb;
  v_new jsonb;
begin
  if (select auth.uid()) is null or not (select rentals.is_admin()) then
    raise exception 'Only the admin changes KPI settings.' using errcode = '42501';
  end if;
  select d.unit into v_unit from rentals.kpi_definitions d where d.key = p_key;
  if not found then
    raise exception 'Choose a KPI.' using errcode = '22023';
  end if;
  if coalesce(abs(p_below), 0) > 1000000000000000 or coalesce(abs(p_above), 0) > 1000000000000000 then
    raise exception 'That alert level is out of range.' using errcode = 'P0001';
  end if;
  if v_unit <> 'centavos' and (p_below < 0 or p_above < 0) then
    raise exception 'This alert level cannot be negative.' using errcode = 'P0001';
  end if;
  if p_below is not null and p_above is not null and p_below >= p_above then
    raise exception 'The "below" level must be lower than the "above" level.' using errcode = 'P0001';
  end if;
  select s.value into v_all from rentals.kpi_settings s where s.key = 'alert_levels' for update;
  v_old := v_all -> p_key;
  v_new := case when p_below is null and p_above is null then null
                else jsonb_strip_nulls(jsonb_build_object('below', p_below, 'above', p_above)) end;
  if v_old is not distinct from v_new then
    return;
  end if;
  update rentals.kpi_settings
  set value = case when v_new is null then v_all - p_key else v_all || jsonb_build_object(p_key, v_new) end
  where key = 'alert_levels';
  perform rentals.audit_write('kpi_settings.changed', 'kpi_settings', 'alert_levels', jsonb_build_object(p_key, v_old), jsonb_build_object(p_key, v_new));
end
$$;

-- ---------------------------------------------------------------------------
-- Rule 79: kpi_alerts. One row per KPI per period, never changed.
-- ---------------------------------------------------------------------------

create table if not exists rentals.kpi_alerts (
  id uuid primary key default gen_random_uuid(),
  kpi_key text not null references rentals.kpi_definitions (key) on delete restrict,
  -- The month the alert belongs to (rule 79: once per KPI per period).
  period_start date not null constraint kpi_alerts_period_check check (extract(day from period_start) = 1),
  -- The days the figure was worked out for.
  measured_from date not null,
  measured_to date not null,
  side text not null constraint kpi_alerts_side_check check (side in ('below', 'above')),
  level numeric not null,
  value numeric not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),  -- by convention; never changes
  constraint kpi_alerts_once_per_period unique (kpi_key, period_start)
);

drop trigger if exists kpi_alerts_append_only on rentals.kpi_alerts;
create trigger kpi_alerts_append_only
  before update or delete on rentals.kpi_alerts
  for each row execute function rentals.refuse_change();

drop trigger if exists kpi_alerts_no_truncate on rentals.kpi_alerts;
create trigger kpi_alerts_no_truncate
  before truncate on rentals.kpi_alerts
  for each statement execute function rentals.refuse_change();

alter table rentals.kpi_alerts enable row level security;
revoke all on rentals.kpi_alerts from public, anon, authenticated;
grant select on rentals.kpi_alerts to authenticated;
grant select, insert on rentals.kpi_alerts to app_rentals;

drop policy if exists kpi_alerts_select_audience on rentals.kpi_alerts;
create policy kpi_alerts_select_audience on rentals.kpi_alerts
  for select to authenticated
  using (rentals.kpi_key_visible(kpi_key));

-- Scheduled job 10. Checks every KPI that has an alert level and writes an
-- alert for each one that is past it and has none yet for its period.
-- Returns how many were written; running it again writes none.
create or replace function rentals.check_kpi_alerts()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_today date := rentals.manila_today();
  v_month date := date_trunc('month', rentals.manila_today())::date;
  v_levels jsonb;
  v_item record;
  v_from date;
  v_to date;
  v_period date;
  v_value numeric;
  v_below numeric;
  v_above numeric;
  v_rows integer;
  v_written integer := 0;
begin
  select s.value into v_levels from rentals.kpi_settings s where s.key = 'alert_levels';
  for v_item in
    select d.key, d.timing, l.value as level
    from jsonb_each(coalesce(v_levels, '{}'::jsonb)) l
    join rentals.kpi_definitions d on d.key = l.key
    order by d.sort_order
  loop
    if v_item.timing = 'as_of' then
      v_period := v_month;
      v_from := v_month;
      v_to := v_today;
    else
      v_period := (v_month - interval '1 month')::date;
      v_from := v_period;
      v_to := v_month - 1;
    end if;
    continue when exists (select 1 from rentals.kpi_alerts a where a.kpi_key = v_item.key and a.period_start = v_period);
    v_value := (rentals.kpi_compute(v_item.key, v_from, v_to, null, true) ->> 'value')::numeric;
    v_below := (v_item.level ->> 'below')::numeric;
    v_above := (v_item.level ->> 'above')::numeric;
    if v_value is not null and ((v_below is not null and v_value < v_below) or (v_above is not null and v_value > v_above)) then
      insert into rentals.kpi_alerts (kpi_key, period_start, measured_from, measured_to, side, level, value)
      values (v_item.key, v_period, v_from, v_to,
              case when v_below is not null and v_value < v_below then 'below' else 'above' end,
              case when v_below is not null and v_value < v_below then v_below else v_above end,
              v_value)
      on conflict (kpi_key, period_start) do nothing;
      get diagnostics v_rows = row_count;
      v_written := v_written + v_rows;
    end if;
  end loop;
  return v_written;
end
$$;

-- ---------------------------------------------------------------------------
-- Rule 80: chart_annotations.
-- ---------------------------------------------------------------------------

create table if not exists rentals.chart_annotations (
  id uuid primary key default gen_random_uuid(),
  note_date date not null,
  note text not null constraint chart_annotations_note_check check (char_length(btrim(note)) between 3 and 200),
  -- Null: shown for every property.
  property_id uuid references rentals.properties (id) on delete cascade,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists chart_annotations_date_idx on rentals.chart_annotations (note_date);

alter table rentals.chart_annotations enable row level security;
revoke all on rentals.chart_annotations from public, anon, authenticated;
grant select on rentals.chart_annotations to authenticated;
grant select, insert, delete on rentals.chart_annotations to app_rentals;

-- Everyone who can open a KPI page reads the notes on its charts.
drop policy if exists chart_annotations_select_kpi on rentals.chart_annotations;
create policy chart_annotations_select_kpi on rentals.chart_annotations
  for select to authenticated
  using (rentals.kpi_can_see('money') or rentals.kpi_can_see('hr'));

create or replace function rentals.add_chart_annotation(p_note_date date, p_note text, p_property_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text := btrim(coalesce(p_note, ''));
  v_id uuid;
begin
  if (select auth.uid()) is null or not (select rentals.is_admin()) then
    raise exception 'Only the admin pins a note to the charts.' using errcode = '42501';
  end if;
  if p_note_date is null or p_note_date < date '2000-01-01' or p_note_date > date '2100-12-31' then
    raise exception 'Enter the date of the note.' using errcode = 'P0001';
  end if;
  if char_length(v_note) < 3 or char_length(v_note) > 200 then
    raise exception 'Write the note in 3 to 200 characters.' using errcode = 'P0001';
  end if;
  if p_property_id is not null and not exists (select 1 from rentals.properties p where p.id = p_property_id) then
    raise exception 'That property was not found.' using errcode = 'P0002';
  end if;
  insert into rentals.chart_annotations (note_date, note, property_id, created_by)
  values (p_note_date, v_note, p_property_id, (select auth.uid()))
  returning id into v_id;
  perform rentals.audit_write('chart_annotation.added', 'chart_annotations', v_id::text, null,
    jsonb_build_object('note_date', p_note_date, 'note', v_note, 'property_id', p_property_id));
  return v_id;
end
$$;

create or replace function rentals.remove_chart_annotation(p_annotation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row rentals.chart_annotations%rowtype;
begin
  if (select auth.uid()) is null or not (select rentals.is_admin()) then
    raise exception 'Only the admin removes a chart note.' using errcode = '42501';
  end if;
  delete from rentals.chart_annotations a where a.id = p_annotation_id returning * into v_row;
  if not found then
    raise exception 'That note was not found.' using errcode = 'P0002';
  end if;
  perform rentals.audit_write('chart_annotation.removed', 'chart_annotations', p_annotation_id::text,
    jsonb_build_object('note_date', v_row.note_date, 'note', v_row.note, 'property_id', v_row.property_id), null);
end
$$;

revoke all on function rentals.set_kpi_weekly_summary(boolean) from public, anon, authenticated;
revoke all on function rentals.set_kpi_alert_level(text, numeric, numeric) from public, anon, authenticated;
revoke all on function rentals.check_kpi_alerts() from public, anon, authenticated;
revoke all on function rentals.add_chart_annotation(date, text, uuid) from public, anon, authenticated;
revoke all on function rentals.remove_chart_annotation(uuid) from public, anon, authenticated;
grant execute on function rentals.set_kpi_weekly_summary(boolean) to authenticated;
grant execute on function rentals.set_kpi_alert_level(text, numeric, numeric) to authenticated;
grant execute on function rentals.add_chart_annotation(date, text, uuid) to authenticated;
grant execute on function rentals.remove_chart_annotation(uuid) to authenticated;
