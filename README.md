# HRIS for a Philippine SME

Employee records, attendance, leave, and a payroll-ready monthly export for a company of roughly 10 to 200 people. It does **no payroll computation**; it produces the numbers payroll needs.

Next.js 15 (App Router), TypeScript, Tailwind CSS, shadcn/ui-style components, and Postgres.

> **Stack change: the database moved from SQLite (`node:sqlite`) to Postgres on Supabase.**
> The owner decided the app must run on Vercel, and Vercel keeps no files between requests, so a SQLite file cannot hold the data there.
> The data now lives in a Supabase Postgres database, reached with [postgres.js](https://github.com/porsager/postgres).
> On your own machine, with no `DATABASE_URL`, the app uses [PGlite](https://pglite.dev) instead: real Postgres compiled to WebAssembly, no server and no account, kept in `data/pg/`. The tests use the same thing in memory.
> Pages, rules, messages and reports are unchanged.

## Run it

Needs Node 22.13 or later (`.nvmrc`).

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000 and log in with the password `admin`. The first boot creates a local database in `data/pg/` and loads demo data: 12 employees, 30 days of attendance, leave requests and holidays, all dated relative to today. The first page takes a few seconds while the local database starts.

## Before real use

Set these environment variables (see `.env.example`):

| Name | Purpose |
|---|---|
| `ADMIN_PASSWORD` | The single shared HR admin password |
| `SESSION_SECRET` | Key for signing the session cookie |
| `DATABASE_URL` | Postgres connection string: the Supabase **transaction pooler** URI (port 6543). Unset = local PGlite in `data/pg/` |
| `DB_SCHEMA` | The schema that holds this app's tables. Defaults to `hr`. The `public` schema is never used |

In development the app falls back to `admin` and a fixed secret and shows a warning banner. In production it refuses every login until both are set.

Then start with an empty database: `npm run db:empty`, log in, and fill in Settings (company name, departments, positions, schedules, leave types, holidays) before adding employees.

## The database

- **On Vercel** set `DATABASE_URL`, `ADMIN_PASSWORD` and `SESSION_SECRET` in the project settings. Without `DATABASE_URL` the app refuses to start there, because it would have nowhere to keep data.
- **First boot.** The app creates its own schema (`hr`) and tables when they are missing and loads the demo data once. A one-row table, `app_meta`, records that this was done, so it never seeds twice. To start a hosted database empty instead, run `db:empty` against it before the first visit (see below).
- **Resetting a hosted database is guarded.** `npm run db:reset` and `npm run db:empty` drop and recreate only the app's own schema. When `DATABASE_URL` is set they refuse to run unless `ALLOW_REMOTE_RESET=1` is also set, so nobody wipes the real data by accident. These scripts do not read `.env` files: with nothing exported in the shell they act on the local database.
- **Writers take turns.** Every change runs in a transaction that first takes one Postgres advisory lock, so two people saving at once cannot interleave (this replaces SQLite's `BEGIN IMMEDIATE`).
- **Login lockout is stored in a table** (`login_attempts`), not in memory, because a serverless host runs several copies of the app.
- **Nothing sensitive is logged.** Database errors are reduced to their error code before they can reach a log: driver messages can quote salaries or ID numbers. The connection string is never printed. `HRIS_DB_DEBUG=1` turns full database messages back on and is for local debugging and tests only; never set it on a server.
- **Not exercised:** this conversion was built and tested on PGlite. The hosted Supabase connection itself has not been run; check one deployment end to end before relying on it.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` then `npm run start` | Production build and server |
| `npm run test` | Rule tests, on an in-memory Postgres (PGlite) |
| `npm run lint` | Lint |
| `npm run db:reset` | Drop the app's schema and load the demo data again |
| `npm run db:empty` | Drop the app's schema and create the tables only (for checking empty states) |

For the local database, stop the server before `db:reset` or `db:empty` and start it again afterwards: only one process can open `data/pg/` at a time.

## Where things are

| Path | What |
|---|---|
| `lib/attendance.ts` | Late and undertime, the status of one employee on one date, the status grid |
| `lib/leave.ts` | Leave days, balances (always calculated, never stored), approve, deny, cancel |
| `lib/reports.ts` | The monthly attendance summary and its CSV |
| `lib/import.ts`, `lib/csv.ts` | Attendance CSV import, CSV reading and writing |
| `lib/employees.ts`, `lib/settings.ts`, `lib/dashboard.ts` | Records, reference data, dashboard numbers |
| `lib/db-core.ts` | The small async `Db` interface every rule uses, the write-transaction helper, shared lookups |
| `lib/db-open.ts`, `lib/db.ts` | The two drivers (postgres.js, PGlite), schema creation and first-boot seed; the server's one connection |
| `lib/schema.ts`, `lib/seed.ts`, `scripts/db.ts` | Tables, demo data, the reset scripts |
| `lib/session.ts`, `lib/auth.ts`, `lib/lockout.ts`, `middleware.ts` | Signed session cookie, login lockout, route protection |
| `tests/` | One file per rule area |

## Decisions worth knowing

- **Timezone** is Asia/Manila everywhere, including what counts as "today".
- **Late and undertime are stored when a record is saved.** Changing a schedule later does not rewrite past records.
- **Leave is in whole days**, counted only on scheduled work days that are not holidays. Balances are per calendar year with no carry-over.
- **Approval is blocked when the balance is too low.** "Leave without pay" has no limit and is reported separately.
- **The monthly report** counts the current month up to yesterday. On every row, present + absent + paid leave + unpaid leave = working days.
- **Holidays**: the seed has the fixed-date national holidays for this year and next. Add the movable ones (Holy Week, Eid, newly proclaimed days) in Settings each year.
- **Employees are never deleted**, only marked resigned with a separation date.
- **The audit log** records what happened and when, not who: there is one shared password.
- **On leave today** on the dashboard lists approved leave whose dates cover today, unless that person has clocked in.

## Attendance CSV format

```
employee_no,date,time_in,time_out
EMP-0001,2026-07-06,09:00,18:00
EMP-0002,07/06/2026,8:55 AM,6:05 PM
EMP-0003,2026-07-06,09:10,
```

Extra columns are ignored. A row for an employee and date that already has a record replaces it, so importing the same file twice changes nothing.

## Notes on the build

- The UI components in `components/ui` follow shadcn/ui conventions (class-variance-authority, `cn`, CSS-variable tokens, `components.json`) but were written by hand: the shadcn registry was not reachable from the build environment. Running `npx shadcn@latest add <component>` later will work alongside them.
- Not in this version: payroll computation, overtime and night differential, employee logins, multiple admin users, biometric devices, file uploads, half-day leave, leave carry-over, night shifts, notifications.
