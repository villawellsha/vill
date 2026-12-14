// Postgres. Quantities are integer thousandths. Costs are double precision
// pesos rounded to 4 decimals. Timestamps are ISO 8601 UTC text, as the spec
// defines them, so they sort and compare as text.
// Everything is created inside the app's own schema (see lib/db-core.ts).
export const SCHEMA = `
create table if not exists app_meta (
  key   text primary key,
  value text not null
);
create table if not exists categories (
  id   integer generated always as identity primary key,
  name text not null
);
create unique index if not exists categories_name on categories (lower(name));
create table if not exists units (
  id   integer generated always as identity primary key,
  name text not null
);
create unique index if not exists units_name on units (lower(name));
create table if not exists suppliers (
  id      integer generated always as identity primary key,
  name    text not null,
  contact text not null default '',
  active  boolean not null default true
);
create unique index if not exists suppliers_name on suppliers (lower(name));
create table if not exists items (
  id           integer generated always as identity primary key,
  sku          text not null,
  name         text not null,
  category_id  integer not null references categories(id),
  unit_id      integer not null references units(id),
  kind         text not null check (kind in ('consumable', 'reusable')),
  qty          integer not null default 0 check (qty >= 0),
  avg_cost     double precision not null default 0 check (avg_cost >= 0),
  min_on_hand  integer not null default 0 check (min_on_hand >= 0),
  storage_note text,
  active       boolean not null default true,
  created_at   text not null
);
create unique index if not exists items_sku on items (upper(sku));
create table if not exists movements (
  id           integer generated always as identity primary key,
  item_id      integer not null references items(id),
  type         text not null check (type in ('receive', 'use', 'adjust')),
  qty_delta    integer not null,
  unit_cost    double precision,
  doc_no       text not null,
  ref_no       text,
  supplier_id  integer references suppliers(id),
  purpose      text check (purpose is null or purpose in ('guest_rooms', 'event', 'pool', 'kitchen', 'cleaning', 'other')),
  purpose_text text,
  reason       text,
  note         text,
  actor        text not null check (actor in ('owner', 'staff')),
  actor_name   text not null,
  created_at   text not null
);
create table if not exists count_sessions (
  id          integer generated always as identity primary key,
  doc_no      text not null unique,
  scope       text not null check (scope in ('all', 'category')),
  category_id integer references categories(id),
  status      text not null check (status in ('open', 'posted', 'discarded')),
  started_at  text not null,
  started_by  text not null,
  posted_at   text,
  posted_by   text
);
create table if not exists count_lines (
  id         integer generated always as identity primary key,
  session_id integer not null references count_sessions(id),
  item_id    integer not null references items(id),
  expected   integer not null,
  actual     integer check (actual is null or actual >= 0),
  variance   integer,
  unique (session_id, item_id)
);
create table if not exists doc_counters (
  prefix  text not null,
  period  text not null,
  last_no integer not null,
  primary key (prefix, period)
);
create table if not exists posted_keys (
  form_key   text primary key,
  doc_no     text not null,
  created_at text not null
);
-- Login lockout lives in the database because a serverless host runs several
-- short-lived copies of the app. Times are epoch milliseconds.
create table if not exists login_attempts (
  ip           text primary key,
  failures     integer not null default 0,
  locked_until bigint not null default 0
);

create index if not exists movements_item_id on movements (item_id, id);
create index if not exists movements_created on movements (created_at);
create index if not exists movements_type_created on movements (type, created_at);
create index if not exists movements_doc on movements (doc_no);
create index if not exists items_category on items (category_id);
-- Only one count session can be open at a time.
create unique index if not exists count_one_open on count_sessions (status) where status = 'open';

-- Movements are immutable: the ledger can only grow.
create or replace function movements_immutable() returns trigger language plpgsql as $fn$
begin
  raise exception 'Movements are immutable and cannot be changed or deleted.';
end
$fn$;
drop trigger if exists movements_no_change on movements;
create trigger movements_no_change before update or delete on movements
  for each row execute function movements_immutable();
drop trigger if exists movements_no_truncate on movements;
create trigger movements_no_truncate before truncate on movements
  for each statement execute function movements_immutable();
`;
