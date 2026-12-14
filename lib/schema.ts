// Section 3 of the spec. Money is whole pesos. Booking times are Manila local
// time as "YYYY-MM-DD HH:MM"; created_at / updated_at are ISO 8601 UTC.
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS halls (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  capacity INTEGER NOT NULL,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS packages (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  group_name TEXT NOT NULL CHECK (group_name IN ('celebrate','stay')),
  summary TEXT NOT NULL DEFAULT '',
  inclusions TEXT NOT NULL DEFAULT '[]',
  hall_id INTEGER REFERENCES halls(id),
  rooms_needed INTEGER NOT NULL DEFAULT 0,
  pricing TEXT NOT NULL CHECK (pricing IN ('flat','per_guest','base_plus_extra')),
  price INTEGER NOT NULL,
  base_guests INTEGER,
  extra_guest_fee INTEGER,
  min_guests INTEGER NOT NULL,
  max_guests INTEGER NOT NULL,
  damage_deposit INTEGER NOT NULL DEFAULT 0,
  image TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS package_slots (
  id INTEGER PRIMARY KEY,
  package_id INTEGER NOT NULL REFERENCES packages(id),
  label TEXT NOT NULL,
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  ends_next_day INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  token_hash TEXT NOT NULL UNIQUE,
  package_id INTEGER NOT NULL REFERENCES packages(id),
  slot_id INTEGER NOT NULL REFERENCES package_slots(id),
  hall_id INTEGER REFERENCES halls(id),
  rooms_needed INTEGER NOT NULL,
  event_date TEXT NOT NULL,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  guests INTEGER NOT NULL,
  occasion TEXT,
  customer_name TEXT NOT NULL,
  mobile TEXT NOT NULL,
  email TEXT,
  notes TEXT,
  package_snapshot TEXT NOT NULL,
  slot_snapshot TEXT NOT NULL,
  price_total INTEGER NOT NULL,
  deposit_due INTEGER NOT NULL,
  damage_deposit INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','confirmed','completed','cancelled')),
  source TEXT NOT NULL CHECK (source IN ('online','staff')),
  admin_notes TEXT,
  cancel_reason TEXT,
  idempotency_key TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  kind TEXT NOT NULL CHECK (kind IN ('deposit','balance','full','damage_deposit','damage_refund','refund','credit')),
  amount INTEGER NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('gcash','cash')),
  reference TEXT,
  status TEXT NOT NULL CHECK (status IN ('submitted','verified','rejected')),
  note TEXT,
  created_at TEXT NOT NULL,
  verified_at TEXT
);

CREATE TABLE IF NOT EXISTS blocks (
  id INTEGER PRIMARY KEY,
  hall_id INTEGER REFERENCES halls(id),
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bookings_date_status ON bookings(event_date, status);
CREATE INDEX IF NOT EXISTS idx_bookings_status_created ON bookings(status, created_at);
CREATE INDEX IF NOT EXISTS idx_bookings_hall_start ON bookings(hall_id, start_at);
CREATE INDEX IF NOT EXISTS idx_payments_booking ON payments(booking_id);
CREATE INDEX IF NOT EXISTS idx_payments_reference ON payments(reference);
CREATE INDEX IF NOT EXISTS idx_slots_package ON package_slots(package_id);
`;
