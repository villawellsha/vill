// Section 3 of the spec, as Postgres tables. Money is whole pesos. Booking
// times are Manila local time as text "YYYY-MM-DD HH:MM" (they sort in time
// order); created_at / updated_at are ISO 8601 UTC text, as the spec defines.
// Flags are integers 0/1. Run one statement at a time by ensureSchema().
import { SUITE_SCHEMA } from "./suite/schema";

export const SCHEMA: string[] = [
  `create table if not exists halls (
    id integer generated always as identity primary key,
    name text not null,
    capacity integer not null,
    active integer not null default 1
  )`,
  `create table if not exists packages (
    id integer generated always as identity primary key,
    code text not null unique,
    name text not null,
    group_name text not null check (group_name in ('celebrate','stay')),
    summary text not null default '',
    inclusions text not null default '[]',
    hall_id integer references halls(id),
    rooms_needed integer not null default 0,
    pricing text not null check (pricing in ('flat','per_guest','base_plus_extra')),
    price integer not null,
    base_guests integer,
    extra_guest_fee integer,
    min_guests integer not null,
    max_guests integer not null,
    damage_deposit integer not null default 0,
    image text not null default '',
    active integer not null default 1,
    sort_order integer not null default 0
  )`,
  `create table if not exists package_slots (
    id integer generated always as identity primary key,
    package_id integer not null references packages(id),
    label text not null,
    start_time text not null,
    end_time text not null,
    ends_next_day integer not null default 0,
    active integer not null default 1
  )`,
  `create table if not exists bookings (
    id integer generated always as identity primary key,
    code text not null unique,
    token_hash text not null unique,
    package_id integer not null references packages(id),
    slot_id integer not null references package_slots(id),
    hall_id integer references halls(id),
    rooms_needed integer not null,
    event_date text not null,
    start_at text not null,
    end_at text not null,
    guests integer not null,
    occasion text,
    customer_name text not null,
    mobile text not null,
    email text,
    notes text,
    package_snapshot text not null,
    slot_snapshot text not null,
    price_total integer not null,
    deposit_due integer not null,
    damage_deposit integer not null,
    status text not null check (status in ('pending','confirmed','completed','cancelled')),
    source text not null check (source in ('online','staff')),
    admin_notes text,
    cancel_reason text,
    idempotency_key text not null unique,
    created_at text not null,
    updated_at text not null
  )`,
  `create table if not exists payments (
    id integer generated always as identity primary key,
    booking_id integer not null references bookings(id),
    kind text not null check (kind in ('deposit','balance','full','damage_deposit','damage_refund','refund','credit')),
    amount integer not null,
    method text not null check (method in ('gcash','cash')),
    reference text,
    status text not null check (status in ('submitted','verified','rejected')),
    note text,
    created_at text not null,
    verified_at text
  )`,
  `create table if not exists blocks (
    id integer generated always as identity primary key,
    hall_id integer references halls(id),
    start_at text not null,
    end_at text not null,
    reason text not null,
    created_at text not null
  )`,
  `create table if not exists settings (
    key text primary key,
    value text not null
  )`,
  // Login lockout lives in the database: a serverless host runs several copies of the app.
  `create table if not exists login_attempts (
    ip text primary key,
    failures integer not null default 0,
    locked_until bigint not null default 0
  )`,
  `create index if not exists idx_bookings_date_status on bookings(event_date, status)`,
  `create index if not exists idx_bookings_status_created on bookings(status, created_at)`,
  `create index if not exists idx_bookings_hall_start on bookings(hall_id, start_at)`,
  `create index if not exists idx_payments_booking on payments(booking_id)`,
  `create index if not exists idx_payments_reference on payments(reference)`,
  `create index if not exists idx_slots_package on package_slots(package_id)`,

  // ── SPEC-07 (suite integration). Added columns are nullable, so a database
  // made before the integration keeps working and is upgraded on the next boot.
  // Who took a staff booking (a display name from the HR staff list, or free text).
  `alter table bookings add column if not exists staff_name text`,
  // When a booking was cancelled (updated_at also moves when notes are saved).
  `alter table bookings add column if not exists cancelled_at text`,
  // Enquiries sent by the website's contact form (section 6.1).
  `create table if not exists enquiries (
    id integer generated always as identity primary key,
    name text not null,
    mobile text not null,
    occasion text not null default '',
    preferred_date text,
    guests integer,
    message text not null default '',
    status text not null default 'new' check (status in ('new','replied','booked','closed')),
    notes text,
    handled_by text,
    booking_id integer references bookings(id),
    created_at text not null,
    updated_at text not null
  )`,
  `create index if not exists idx_enquiries_status_created on enquiries(status, created_at)`,
  // The kit's own tables: outbox, inbox, used enter tokens, remembered reads, neighbour checks.
  ...SUITE_SCHEMA,
];
