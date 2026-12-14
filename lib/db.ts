import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { seedDatabase } from "./seed";

// The single SQLite connection. Schema is created and (when the database is
// brand new) seeded on first use. Only lib/repo/* may run queries against it.

const SCHEMA = `
CREATE TABLE IF NOT EXISTS packages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('event','stay')),
  tagline TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  occasions TEXT NOT NULL DEFAULT '[]',
  start_time TEXT NOT NULL,
  end_time TEXT NOT NULL,
  end_day_offset INTEGER NOT NULL DEFAULT 0,
  included_pax INTEGER NOT NULL,
  max_pax INTEGER NOT NULL,
  extra_pax_fee INTEGER NOT NULL DEFAULT 0,
  base_rate INTEGER NOT NULL,
  weekend_rate INTEGER NOT NULL,
  inclusions TEXT NOT NULL DEFAULT '[]',
  photos TEXT NOT NULL DEFAULT '[]',
  sort INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS blackouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL CHECK (source IN ('airbnb','maintenance','owner','other'))
);
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  package_id INTEGER NOT NULL REFERENCES packages(id),
  kind TEXT NOT NULL CHECK (kind IN ('event','stay')),
  occasion TEXT NOT NULL DEFAULT '',
  guest_name TEXT NOT NULL,
  mobile TEXT NOT NULL,
  email TEXT,
  pax INTEGER NOT NULL,
  requests TEXT NOT NULL DEFAULT '',
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  units INTEGER NOT NULL,
  subtotal INTEGER NOT NULL,
  extra_pax_total INTEGER NOT NULL,
  total INTEGER NOT NULL,
  price_override_note TEXT,
  deposit_due INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','confirmed','ongoing','completed','declined','cancelled')),
  status_reason TEXT,
  source TEXT NOT NULL CHECK (source IN ('website','facebook','phone','walk_in','airbnb','other')),
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE INDEX IF NOT EXISTS bookings_window ON bookings (start_at, end_at);
CREATE INDEX IF NOT EXISTS bookings_status ON bookings (status);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  kind TEXT NOT NULL CHECK (kind IN ('deposit','balance','other')),
  amount INTEGER NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('gcash','cash','bank')),
  ref TEXT,
  received_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS payments_booking ON payments (booking_id);
CREATE TABLE IF NOT EXISTS inquiries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL CHECK (type IN ('message','consultation','quote')),
  name TEXT NOT NULL,
  mobile TEXT NOT NULL,
  email TEXT,
  occasion TEXT,
  preferred_date TEXT,
  pax INTEGER,
  budget TEXT,
  message TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','contacted','won','lost')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  guest_name TEXT NOT NULL,
  occasion TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  published INTEGER NOT NULL DEFAULT 0,
  is_placeholder INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS content (
  key TEXT PRIMARY KEY,
  json TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- Supporting table (not in the spec's data model): rate limiting for logins,
-- forms and bookings. "at" is epoch milliseconds.
CREATE TABLE IF NOT EXISTS rate_hits (
  bucket TEXT NOT NULL,
  ip TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS rate_hits_lookup ON rate_hits (bucket, ip, at);
-- Marks that first-boot setup has run, so an emptied database stays empty.
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
`;

type Global = typeof globalThis & { __vwDb?: DatabaseSync };

function open(): DatabaseSync {
  const file = process.env.DATABASE_PATH || path.join(process.cwd(), "data", "villa.db");
  if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  return db;
}

export function getDb(): DatabaseSync {
  const g = globalThis as Global;
  if (!g.__vwDb) {
    const db = open();
    // Publish the connection before seeding: the seed runs through the repos.
    g.__vwDb = db;
    const seeded = db.prepare("SELECT value FROM meta WHERE key = 'seeded'").get();
    if (!seeded) {
      tx(() => {
        // SEED_DEMO=0 boots a truly empty database (used to check empty states).
        if (process.env.SEED_DEMO !== "0") seedDatabase();
        db.prepare("INSERT OR REPLACE INTO meta (key, value) VALUES ('seeded', ?)").run(
          new Date().toISOString(),
        );
      });
    }
  }
  return g.__vwDb;
}

/**
 * Run `fn` inside one BEGIN IMMEDIATE transaction: the write lock is taken up
 * front, so a check-then-write inside it cannot be interleaved with another
 * writer. Nested calls join the outer transaction.
 */
export function tx<T>(fn: () => T): T {
  const db = getDb();
  if (db.isTransaction) return fn();
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  }
}

/** Test helper: drop the cached connection so the next call reopens it. */
export function resetDbForTests(): void {
  const g = globalThis as Global;
  g.__vwDb?.close();
  g.__vwDb = undefined;
}
