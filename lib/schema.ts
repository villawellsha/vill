// Quantities are INTEGER thousandths. Costs are REAL pesos rounded to 4 decimals.
// Timestamps are ISO 8601 UTC text.
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS categories (
  id   INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE IF NOT EXISTS units (
  id   INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);
CREATE TABLE IF NOT EXISTS suppliers (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  contact TEXT NOT NULL DEFAULT '',
  active  INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1))
);
CREATE TABLE IF NOT EXISTS items (
  id           INTEGER PRIMARY KEY,
  sku          TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name         TEXT NOT NULL,
  category_id  INTEGER NOT NULL REFERENCES categories(id),
  unit_id      INTEGER NOT NULL REFERENCES units(id),
  kind         TEXT NOT NULL CHECK (kind IN ('consumable', 'reusable')),
  qty          INTEGER NOT NULL DEFAULT 0 CHECK (qty >= 0),
  avg_cost     REAL NOT NULL DEFAULT 0 CHECK (avg_cost >= 0),
  min_on_hand  INTEGER NOT NULL DEFAULT 0 CHECK (min_on_hand >= 0),
  storage_note TEXT,
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS movements (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id      INTEGER NOT NULL REFERENCES items(id),
  type         TEXT NOT NULL CHECK (type IN ('receive', 'use', 'adjust')),
  qty_delta    INTEGER NOT NULL,
  unit_cost    REAL,
  doc_no       TEXT NOT NULL,
  ref_no       TEXT,
  supplier_id  INTEGER REFERENCES suppliers(id),
  purpose      TEXT CHECK (purpose IS NULL OR purpose IN ('guest_rooms', 'event', 'pool', 'kitchen', 'cleaning', 'other')),
  purpose_text TEXT,
  reason       TEXT,
  note         TEXT,
  actor        TEXT NOT NULL CHECK (actor IN ('owner', 'staff')),
  actor_name   TEXT NOT NULL,
  created_at   TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS count_sessions (
  id          INTEGER PRIMARY KEY,
  doc_no      TEXT NOT NULL UNIQUE,
  scope       TEXT NOT NULL CHECK (scope IN ('all', 'category')),
  category_id INTEGER REFERENCES categories(id),
  status      TEXT NOT NULL CHECK (status IN ('open', 'posted', 'discarded')),
  started_at  TEXT NOT NULL,
  started_by  TEXT NOT NULL,
  posted_at   TEXT,
  posted_by   TEXT
);
CREATE TABLE IF NOT EXISTS count_lines (
  id         INTEGER PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES count_sessions(id),
  item_id    INTEGER NOT NULL REFERENCES items(id),
  expected   INTEGER NOT NULL,
  actual     INTEGER CHECK (actual IS NULL OR actual >= 0),
  variance   INTEGER,
  UNIQUE (session_id, item_id)
);
CREATE TABLE IF NOT EXISTS doc_counters (
  prefix  TEXT NOT NULL,
  period  TEXT NOT NULL,
  last_no INTEGER NOT NULL,
  PRIMARY KEY (prefix, period)
);
CREATE TABLE IF NOT EXISTS posted_keys (
  form_key   TEXT PRIMARY KEY,
  doc_no     TEXT NOT NULL,
  created_at TEXT NOT NULL
);
-- Not in the spec's model: one flag that says the placeholder seed is loaded,
-- so the app can label the sample data as sample data.
CREATE TABLE IF NOT EXISTS app_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS movements_item_id ON movements (item_id, id);
CREATE INDEX IF NOT EXISTS movements_created ON movements (created_at);
CREATE INDEX IF NOT EXISTS movements_type_created ON movements (type, created_at);
CREATE INDEX IF NOT EXISTS movements_doc ON movements (doc_no);
CREATE INDEX IF NOT EXISTS items_category ON items (category_id);
-- Only one count session can be open at a time.
CREATE UNIQUE INDEX IF NOT EXISTS count_one_open ON count_sessions (status) WHERE status = 'open';

-- Movements are immutable: the ledger can only grow.
CREATE TRIGGER IF NOT EXISTS movements_no_update BEFORE UPDATE ON movements
BEGIN
  SELECT RAISE(ABORT, 'Movements are immutable and cannot be changed.');
END;
CREATE TRIGGER IF NOT EXISTS movements_no_delete BEFORE DELETE ON movements
BEGIN
  SELECT RAISE(ABORT, 'Movements are immutable and cannot be deleted.');
END;
`;
