// The kit's tables. An app appends these statements to its own schema creation
// (they are safe to run on every boot). No schema-qualified names: the app has
// already pointed search_path at its own schema.
//
// Times are stored as UTC ISO-8601 text ("2026-12-15T02:00:00.000Z"), written by
// the app, so they compare correctly as text and read back identically from
// postgres.js and PGlite. Payloads are JSON text for the same reason.

export const SUITE_SCHEMA: string[] = [
  `create table if not exists suite_outbox (
     id integer generated always as identity primary key,
     event_id text not null unique,
     target text not null,
     type text not null,
     payload text not null,
     status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
     attempts integer not null default 0,
     next_try_at text not null,
     claimed_until text,
     expires_at text not null,
     last_error text,
     created_at text not null,
     sent_at text
   )`,
  `create index if not exists suite_outbox_queue on suite_outbox (status, target, id)`,
  `create table if not exists suite_inbox (
     event_id text primary key,
     source text not null,
     type text not null,
     received_at text not null,
     result text not null
   )`,
  `create index if not exists suite_inbox_received on suite_inbox (received_at)`,
  // Enter tokens already used (SUITE-NOTES section 3): a token works once.
  `create table if not exists suite_nonces (
     nonce text primary key,
     expires_at text not null
   )`,
  // Last good answer of each read from a neighbour (section 4.3).
  `create table if not exists suite_cache (
     key text primary key,
     data text not null,
     fetched_at text not null
   )`,
  // Result of the last health check of each neighbour (section 4.4), kept in a
  // table because a serverless host has no memory between requests.
  `create table if not exists suite_checks (
     app text primary key,
     ok boolean not null,
     checked_at text not null,
     detail text not null default '',
     skew_seconds integer
   )`,
];

/** Table names, for an app's reset script or for tests. */
export const SUITE_TABLES = ["suite_outbox", "suite_inbox", "suite_nonces", "suite_cache", "suite_checks"] as const;
