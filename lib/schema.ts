// Postgres. Quantities are integer thousandths. Costs are double precision
// pesos rounded to 4 decimals. Timestamps are ISO 8601 UTC text, as the spec
// defines them, so they sort and compare as text.
// Everything is created inside the app's own schema (see lib/db-core.ts).
//
// Version 2 (SPEC-07, the suite links) adds: units.whole_only,
// items.sold_in_shop, movements.booking_code, the purpose 'shop_sale',
// bookings_ref, shop_shortfalls and the suite kit's own tables. Every
// statement is safe to run again on a database that already has them.
import { SUITE_SCHEMA } from "./suite/schema";

const APP_SCHEMA = `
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
  id         integer generated always as identity primary key,
  name       text not null,
  whole_only boolean not null default false
);
-- A database from before the suite links: add the column, and mark the units
-- that are plainly counted in whole numbers (the owner can change it in Settings).
do $whole$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = current_schema() and table_name = 'units' and column_name = 'whole_only') then
    alter table units add column whole_only boolean not null default false;
    update units set whole_only = true
     where lower(name) in ('pc', 'pcs', 'piece', 'pack', 'box', 'bottle', 'roll', 'set', 'tank', 'jar', 'bar', 'can', 'sachet', 'pair');
  end if;
end
$whole$;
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
  created_at   text not null,
  sold_in_shop boolean not null default false
);
alter table items add column if not exists sold_in_shop boolean not null default false;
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
  purpose      text constraint movements_purpose_check
               check (purpose is null or purpose in ('guest_rooms', 'event', 'pool', 'kitchen', 'cleaning', 'other', 'shop_sale')),
  purpose_text text,
  reason       text,
  note         text,
  actor        text not null check (actor in ('owner', 'staff')),
  actor_name   text not null,
  created_at   text not null,
  booking_code text
);
alter table movements add column if not exists booking_code text;
alter table movements drop constraint if exists movements_purpose_check;
alter table movements add constraint movements_purpose_check
  check (purpose is null or purpose in ('guest_rooms', 'event', 'pool', 'kitchen', 'cleaning', 'other', 'shop_sale'));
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

-- What the booking system has told us about its bookings (SPEC-07 6.2):
-- code, date, times, package name, guest count and status. No guest details.
create table if not exists bookings_ref (
  code            text primary key,
  date            text not null,
  start_time      text not null default '',
  end_time        text not null default '',
  ends_next_day   boolean not null default false,
  package         text not null default '',
  guests          integer,
  status          text not null check (status in ('confirmed', 'cancelled', 'completed')),
  updated_at      text not null,
  completed_at    text,
  prompt_dismissed_at text,
  prompt_dismissed_by text
);
create index if not exists bookings_ref_date on bookings_ref (date);
-- A shop sale the stockroom could not cover (SPEC-07 6.3). Quantities are whole units.
create table if not exists shop_shortfalls (
  id          integer generated always as identity primary key,
  order_code  text not null,
  sku         text not null,
  item_id     integer references items(id),
  quantity    integer not null check (quantity > 0),
  reason      text not null,
  created_at  text not null,
  resolved_at text,
  resolved_by text,
  resolution  text
);
create index if not exists shop_shortfalls_open on shop_shortfalls (resolved_at, item_id);

create index if not exists movements_booking on movements (booking_code) where booking_code is not null;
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

export const SCHEMA = `${APP_SCHEMA}\n${SUITE_SCHEMA.map((statement) => `${statement};`).join("\n")}\n`;
