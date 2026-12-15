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

## Suite links

This app is one of six Villa Wellsha systems (SPEC-07). It is linked to the others over signed HTTPS only; it never reads another app's database and no other app reads this one. Short name: `hr`. Every link is optional: with the variables below unset the app works exactly as before and makes no outbound request.

**What crosses, and what never does.** Other apps may learn four things about a current employee: employee number, display name ("Maria S."), department and position. Salaries, government numbers (SSS, PhilHealth, Pag-IBIG, TIN), birth dates, addresses, mobile numbers and email addresses never leave this app: the answers are built from an explicit list of allowed fields (`lib/suite-data.ts`), and `tests/suite-staff.test.ts` fails if any of those details shows up in a response.

| Variable | Purpose |
|---|---|
| `SUITE_SECRET` | Signs requests between the apps. At least 32 random characters, the same value in all six. Unset = every `/api/suite/` request is refused and nothing is sent |
| `SUITE_SESSION_SECRET` | Signs the launcher's sign-in. Must differ from `SUITE_SECRET`. Unset = signing in through the launcher does not work here |
| `SUITE_URL_KPI` | Address of the dashboard app, which hosts the launcher (`https://wellsha-kpi.vercel.app`). Unset = no "All apps" link; people the app turns away go to its own login |
| `SUITE_URL_BOOK`, `SUITE_URL_STOCK`, `SUITE_URL_SHOP`, `SUITE_URL_SITE` | Addresses of the other apps. Only used by the status page (health check, "Send test"); this app asks them nothing else |
| `SUITE_BYPASS_<APP>` | Optional. Sent as `x-vercel-protection-bypass` to that app when it sits behind Vercel Authentication. A secret |
| `CRON_SECRET` | Lets Vercel Cron call `/api/suite/cron` |

All of them are server-side only and are never logged.

**Signing in.** The admin password still works at `/login` (the fallback for when the launcher is down), with the same lockout as before. A person who signs in at the launcher arrives through `/api/suite/enter?t=…` (a 60-second, single-use token) and gets this app's own 12-hour cookie. **Only the Owner role may enter HR.** Manager and Staff get no cookie and are sent back to the launcher; middleware, every server action and the CSV download check this themselves. "Log out" ends both kinds of session on this app.

**What this app answers** (signed requests only; anything else gets `401 {"error":"unauthorized"}`):

| Endpoint | Callers | Answer |
|---|---|---|
| `GET /api/suite/health` | any suite app | `{"app":"hr","version":"0.1.0","time":"2026-12-15T13:05:00+08:00"}` |
| `GET /api/suite/staff` | `book`, `stock`, `shop`, `kpi` | `{"staff":[{"employee_no":"EMP-0001","display_name":"Maria Clara S.","department":"Admin","position":"HR Officer"}]}`: current employees (not resigned), ordered by employee number, exactly these four fields |
| `GET /api/suite/on-leave?date=YYYY-MM-DD` | `book` | `{"date":"2026-12-15","on_leave":[{"display_name":"Ana D."}]}`: current employees with approved leave covering the date, each once, ordered by name. Not the kind of leave or the reason. A date that is not a real date → `400 {"error":"bad_request"}` |
| `GET /api/suite/summary` | `kpi` | `{"line":"2 leave requests waiting"}` (`"1 leave request waiting"`, or `""` when none) |
| `GET /api/suite/kpi?week=YYYY-MM-DD` | `kpi` | `{"week":"2026-12-07","complete":true,"values":{"attendance_pct":91.7,"late_count":4}}`; a week that is not a Monday → 400 |
| `POST /api/suite/events` | any suite app | Accepts only the status page's `suite.test`; HR receives no other event and sends none |
| `GET /api/suite/cron` | Vercel Cron (`Authorization: Bearer $CRON_SECRET`) or a signed request | Delivers anything waiting in the queue |
| `GET /api/suite/enter?t=<token>` | a browser, from a launcher tile | Sets the suite session for the Owner role and goes to the dashboard |

Shapes the suite contract left open, decided here:

- `display_name` is the whole first-name field plus the first letter of the last name: "Maria Clara Santos" → "Maria Clara S.", "Ana Dela Cruz" → "Ana D.".
- `attendance_pct` = days present ÷ scheduled working days × 100, rounded to one decimal, over all current employees, counted exactly like the monthly attendance report: a scheduled working day is a day on the person's schedule that is not a holiday and falls within their employment; a day on approved leave counts as scheduled and not present; work on a rest day or holiday is in neither number.
- `late_count` = days present on a working day with late minutes above the grace period (the report's "Times late", summed).
- Only dates before today (Manila) are counted, so a running week covers the days already over and says `"complete":false`. When no scheduled working day has been counted (a future week, or nobody employed) both keys are left out of `values`; they are never sent as zero.
- "Current employees" means not marked resigned today. Someone who has since resigned is left out of past weeks as well.

**The cron.** `vercel.json` declares one daily run of `/api/suite/cron` (18:15 UTC). HR queues nothing but test events, so this matters little here.

**When a neighbour is down.** Nothing in HR waits on another app: no page here reads from one. The other apps keep their last copy of the staff list and say how old it is. `/integration` (listed in the menu once any suite variable is set) shows each neighbour with the result of its last health check, what is waiting or failed, the last 50 messages each way, "Send test" per neighbour and "Retry now"; a red banner appears on every page while a message has failed.

**Demo data.** `npm run suite:demo` loads the fictional employees afresh under the villa's name and prints the staff list the other apps' demos use. It refuses to run with `NODE_ENV=production`, and refuses a `DATABASE_URL` unless `ALLOW_REMOTE_RESET=1` is set. Stop the server first.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` then `npm run start` | Production build and server |
| `npm run test` | Rule tests, on an in-memory Postgres (PGlite) |
| `npm run lint` | Lint |
| `npm run db:reset` | Drop the app's schema and load the demo data again |
| `npm run db:empty` | Drop the app's schema and create the tables only (for checking empty states) |
| `npm run suite:demo` | Demo data that agrees with the other suite apps' demos (see Suite links) |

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
| `lib/suite/` | The shared suite kit, copied unchanged from `suite-kit` (signing, queue, inbox, session, route handlers) with its own tests |
| `lib/access.ts`, `lib/suite-app.ts`, `lib/suite-db.ts` | Who may enter (admin password or suite Owner), this app's handle on the kit, the database adapter |
| `lib/suite-data.ts`, `lib/suite-endpoints.ts`, `app/api/suite/` | What HR tells the other apps, and the signed routes that serve it |
| `app/(app)/integration/` | The status page |
| `tests/` | One file per rule area; `suite-*.test.ts` cover the links |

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
