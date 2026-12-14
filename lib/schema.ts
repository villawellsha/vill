// Dates are TEXT "YYYY-MM-DD". Every week_start is a Monday: checked here and in code.
const MONDAY = "CHECK (date(week_start) IS week_start AND strftime('%w', week_start) = '1')";

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS metrics (
  id          INTEGER PRIMARY KEY,
  key         TEXT NOT NULL UNIQUE CHECK (key GLOB '[a-z0-9_]*' AND key NOT GLOB '*[^a-z0-9_]*' AND length(key) BETWEEN 1 AND 40),
  name        TEXT NOT NULL,
  help        TEXT,
  unit        TEXT NOT NULL CHECK (unit IN ('peso','percent','count')),
  direction   TEXT NOT NULL CHECK (direction IN ('up','down')),
  category    TEXT NOT NULL CHECK (category IN ('revenue','cost','pipeline','ops')),
  kind        TEXT NOT NULL CHECK (kind IN ('entered','derived')),
  aggregation TEXT NOT NULL CHECK (aggregation IN ('sum','average')),
  placement   TEXT NOT NULL CHECK (placement IN ('scorecard','ops','none')),
  target      REAL CHECK (target IS NULL OR target >= 0),
  alarm_weeks INTEGER CHECK (alarm_weeks IS NULL OR alarm_weeks >= 1),
  sort        INTEGER NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  system      INTEGER NOT NULL DEFAULT 0 CHECK (system IN (0,1))
);

CREATE TABLE IF NOT EXISTS targets_override (
  id         INTEGER PRIMARY KEY,
  metric_id  INTEGER NOT NULL REFERENCES metrics(id) ON DELETE CASCADE,
  week_start TEXT NOT NULL ${MONDAY},
  target     REAL NOT NULL CHECK (target >= 0),
  UNIQUE (metric_id, week_start)
);

CREATE TABLE IF NOT EXISTS entries (
  id         INTEGER PRIMARY KEY,
  metric_id  INTEGER NOT NULL REFERENCES metrics(id) ON DELETE RESTRICT,
  week_start TEXT NOT NULL ${MONDAY},
  value      REAL NOT NULL CHECK (value >= 0),
  source     TEXT NOT NULL CHECK (source IN ('manual','csv')),
  updated_at TEXT NOT NULL,
  UNIQUE (metric_id, week_start)
);

CREATE TABLE IF NOT EXISTS notes (
  id         INTEGER PRIMARY KEY,
  week_start TEXT NOT NULL UNIQUE ${MONDAY},
  text       TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS entries_week ON entries (week_start);
CREATE INDEX IF NOT EXISTS targets_override_metric_week ON targets_override (metric_id, week_start);

-- Derived metrics are calculated on read and never stored.
CREATE TRIGGER IF NOT EXISTS entries_no_derived_insert BEFORE INSERT ON entries
WHEN (SELECT kind FROM metrics WHERE id = NEW.metric_id) = 'derived'
BEGIN SELECT RAISE(ABORT, 'derived metrics cannot have entries'); END;

CREATE TRIGGER IF NOT EXISTS entries_no_derived_update BEFORE UPDATE ON entries
WHEN (SELECT kind FROM metrics WHERE id = NEW.metric_id) = 'derived'
BEGIN SELECT RAISE(ABORT, 'derived metrics cannot have entries'); END;
`;
