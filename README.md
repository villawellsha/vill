# Supplies and inventory

Stock you can trust for Villa Wellsha Events and Staycation: supplies in, supplies used, live quantities,
a shopping list when things run low, and a physical-count workflow. Built from `SPEC.md`.

> **Database change (owner's decision).** The spec says `node:sqlite`. The app is to run on Vercel,
> which keeps no files, so the data lives in **Postgres on Supabase** instead. Everything else in the
> spec stands. With no `DATABASE_URL` the app uses PGlite (real Postgres compiled to WASM) in
> `data/pg/`, so a fresh clone still boots and seeds itself with no cloud account.
> The hosted connection path (`lib/db-postgres.ts`) has **not** been exercised against a real
> Supabase database by the builder; only the PGlite path was run.

## Run it

Needs Node 22.13 or later.

```
npm install
npm run dev          # http://localhost:3000, seeded on first boot
```

In development with no env vars the passwords are `owner` and `staff` (a warning banner shows).
Type any name at login: it is what the ledger records as "who".

Production: `npm run build && npm run start`. Login is refused until `OWNER_PASSWORD` and
`SESSION_SECRET` are set, and refused entirely if the two passwords are the same.

## Environment variables

| Name | Purpose |
|---|---|
| `OWNER_PASSWORD` | Owner: everything |
| `STAFF_PASSWORD` | Staff: receive, use and count only. Unset = no staff login |
| `SESSION_SECRET` | Key for signing the session cookie (HMAC-SHA256) |
| `DATABASE_URL` | Postgres connection string (Supabase transaction pooler). Unset = local PGlite in `data/pg/` |
| `DB_SCHEMA` | Postgres schema holding this app's tables. Default `stock`. Never `public` |
| `ALLOW_REMOTE_RESET` | Must be `1` before `db:reset` / `db:empty` will touch a `DATABASE_URL` database |
| `PGLITE_DIR` | Optional: another folder for the local database |

See `.env.example`.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run test` | Vitest, on an in-memory Postgres (PGlite) |
| `npm run lint` | ESLint |
| `npm run db:reset` | Drops this app's tables and loads the placeholder data again |
| `npm run db:empty` | Drops this app's tables and recreates them empty |

The two `db:` scripts only ever touch the app's own schema, never drop the schema itself, and refuse to
run against `DATABASE_URL` unless `ALLOW_REMOTE_RESET=1`. For the local database, stop the server first
(PGlite is single-process), then start it again.

## The seeded data is a placeholder

The 36 items, 3 suppliers, names and 60 days of movements loaded on first boot are a **typical example,
not the villa's real stock**; the suppliers are marked "(fictional)". The app shows a "Sample data"
note while they are loaded. To start for real: `npm run db:empty`, then add categories, units,
suppliers and items.

## How the stock stays trustworthy

- Quantities are whole thousandths everywhere inside (`lib/qty.ts` converts at the edges).
  Average cost is rounded to 4 decimals; money values are whole centavos.
- Every stock change goes through `lib/stock.ts`, one transaction per posting. Each transaction
  starts with `pg_advisory_xact_lock`, the Postgres stand-in for `BEGIN IMMEDIATE`, so writers take turns.
- `movements` is immutable: Postgres triggers raise on `UPDATE`, `DELETE` and `TRUNCATE`.
- `/debug` replays the ledger and compares it with the cached quantity and average cost.
- The role and name on a movement come from the signed cookie, never from a form. Staff never
  receive a cost or value figure: the server nulls them before rendering.

## Layout

- `lib/db-core.ts` the `Db` interface, transaction helper, schema create/empty;
  `lib/db-postgres.ts` and `lib/db-pglite.ts` the two drivers; `lib/db.ts` the server singleton.
- `lib/stock.ts` the engine; `lib/items.ts`, `lib/movements.ts`, `lib/counts.ts`, `lib/reports.ts`,
  `lib/dashboard.ts`, `lib/settings.ts` rule and read modules; `lib/seed.ts` the placeholder data.
- `components/ui/` shadcn-style components **written by hand** (the shadcn registry was not
  reachable from the build environment, so the CLI could not be used).
- `tests/` the spec's section 8 tests, written before the engine.

## Deviations from the spec, and why

1. **Postgres instead of `node:sqlite`** (see the top). Consequences: all rule code is async;
   `BEGIN IMMEDIATE` became an advisory lock; the database file `data/inventory.db` became `data/pg/`
   locally; the login lockout counter is a table (`login_attempts`), not memory.
2. **Two extra tables**: `app_meta` (seeded / initialised flags, schema version) and `login_attempts`.
3. **Supplier is optional on a receipt** ("No supplier"), so receiving works before any supplier
   exists, and opening balances have none. The shopping list groups those under "No supplier on record".
4. **Categories and units have no "deactivate"**: the spec's data model gives them no `active` column.
   They can be added, renamed, and deleted only when nothing uses them. Suppliers can be deactivated.
5. **Staff type the unit cost when receiving** and see the totals of what they just typed. The server
   never sends them a cost: not on pages, in action answers, or in CSV routes.
6. **Report windows are Manila calendar days ending today** ("30 days" is today and the 29 before).
   "Unused" means no receipt or use on any of the last 60 calendar days.
7. **Stock value** counts every item that is active or still holds stock, so the report and the
   dashboard always agree.
8. **Inactive items cannot be received or used** (they can still be counted and adjusted).
9. A quantity adjustment is entered as Remove/Add plus a positive quantity rather than a signed number,
   which is harder to get wrong on a phone. The ledger stores the signed quantity.
10. Booking references in the seed (`VW-2611-0004` style) are made-up free text, as the spec says.

## For the owner to decide or supply

- Real `OWNER_PASSWORD`, `STAFF_PASSWORD`, `SESSION_SECRET`, and the Supabase `DATABASE_URL`.
- The real item list, minimums and suppliers (after `npm run db:empty`).
