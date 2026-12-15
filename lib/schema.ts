import { METRIC_SOURCE } from "./metric-defs";
import { SUITE_SCHEMA } from "./suite/schema";

// Postgres. Every table lives in the app's own schema (search_path is set on
// connect), never in "public". Dates are text "YYYY-MM-DD" so the rule code
// compares them as strings. Every week_start is a Monday: checked here and in code.
const MONDAY = "check (week_start ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' and to_char(week_start::date, 'YYYY-MM-DD') = week_start and extract(isodow from week_start::date) = 1)";

/** One statement per item (the trigger function contains semicolons, so the text cannot be split). */
export const SCHEMA: string[] = [
  `create table if not exists app_meta (
    id integer primary key check (id = 1),
    created_at timestamptz not null default now(),
    seeded boolean not null default false
  )`,
  `create table if not exists metrics (
    id integer generated always as identity primary key,
    key text not null unique check (key ~ '^[a-z0-9_]{1,40}$'),
    name text not null,
    help text,
    unit text not null check (unit in ('peso','percent','count')),
    direction text not null check (direction in ('up','down')),
    category text not null check (category in ('revenue','cost','pipeline','ops')),
    kind text not null check (kind in ('entered','derived')),
    aggregation text not null check (aggregation in ('sum','average')),
    placement text not null check (placement in ('scorecard','ops','none')),
    target double precision check (target is null or target >= 0),
    alarm_weeks integer check (alarm_weeks is null or alarm_weeks >= 1),
    source_app text check (source_app in ('book','stock','shop','hr')),
    sort integer not null default 0,
    active boolean not null default true,
    system boolean not null default false
  )`,
  `create table if not exists targets_override (
    id integer generated always as identity primary key,
    metric_id integer not null references metrics(id) on delete cascade,
    week_start text not null ${MONDAY},
    target double precision not null check (target >= 0),
    unique (metric_id, week_start)
  )`,
  `create table if not exists entries (
    id integer generated always as identity primary key,
    metric_id integer not null references metrics(id) on delete restrict,
    week_start text not null ${MONDAY},
    value double precision not null check (value >= 0),
    source text not null check (source in ('manual','csv','auto')),
    updated_at timestamptz not null default now(),
    unique (metric_id, week_start)
  )`,
  `create table if not exists notes (
    id integer generated always as identity primary key,
    week_start text not null unique ${MONDAY},
    text text not null,
    updated_at timestamptz not null default now()
  )`,
  // Login lockout lives in the database: a serverless host runs several copies of the app.
  `create table if not exists login_attempts (
    ip text primary key,
    failures integer not null default 0,
    locked_until timestamptz
  )`,
  `create index if not exists entries_week on entries (week_start)`,
  `create index if not exists targets_override_metric_week on targets_override (metric_id, week_start)`,
  // Derived metrics are calculated on read and never stored.
  `create or replace function entries_no_derived() returns trigger language plpgsql as $fn$
   begin
     if (select kind from metrics where id = new.metric_id) = 'derived' then
       raise exception 'derived metrics cannot have entries';
     end if;
     return new;
   end
   $fn$`,
  `drop trigger if exists entries_no_derived on entries`,
  `create trigger entries_no_derived before insert or update on entries for each row execute function entries_no_derived()`,

  // ── SPEC-07: the suite ────────────────────────────────────────────────────
  // A database made before the suite gains the new column and the new entry
  // source here; on a new one these statements change nothing.
  `alter table metrics add column if not exists source_app text check (source_app in ('book','stock','shop','hr'))`,
  `do $suite$
   begin
     if exists (
       select 1 from pg_constraint c
       join pg_class t on t.oid = c.conrelid
       join pg_namespace n on n.oid = t.relnamespace
       where n.nspname = current_schema() and t.relname = 'entries' and c.conname = 'entries_source_check'
         and pg_get_constraintdef(c.oid) not like '%auto%'
     ) then
       alter table entries drop constraint entries_source_check;
       alter table entries add constraint entries_source_check check (source in ('manual','csv','auto'));
     end if;
   end
   $suite$`,
  // Where each automatic metric comes from (section 6.4). Staff pay, utilities,
  // marketing and other expenses have no source and stay manual.
  `update metrics set source_app = case key ${Object.entries(METRIC_SOURCE).map(([key, app]) => `when '${key}' then '${app}'`).join(" ")} end
   where source_app is null and key in (${Object.keys(METRIC_SOURCE).map((key) => `'${key}'`).join(", ")})`,
  // The latest figure each source app gave for a metric and week. It is kept
  // even when a hand-typed entry stands, so the entry page can show it beside
  // that entry ("automatic: ₱64,000") and offer "Use automatic".
  `create table if not exists auto_values (
    metric_id integer not null references metrics(id) on delete cascade,
    week_start text not null ${MONDAY},
    value double precision not null check (value >= 0),
    fetched_at text not null,
    primary key (metric_id, week_start)
  )`,
  // One row per week and source app: how the last pull went (SUITE-NOTES section 4).
  `create table if not exists suite_pulls (
    week text not null,
    app text not null check (app in ('book','stock','shop','hr')),
    status text not null check (status in ('ok','failed')),
    fetched_at text not null,
    reason text,
    primary key (week, app)
  )`,
  ...SUITE_SCHEMA,
];
