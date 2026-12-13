# HRIS for a Philippine SME

Employee records, attendance, leave, and a payroll-ready monthly export for a company of roughly 10 to 200 people. It does **no payroll computation**; it produces the numbers payroll needs.

Next.js 15 (App Router), TypeScript, Tailwind CSS, shadcn/ui-style components, and SQLite through `node:sqlite` (built into Node, nothing to install).

## Run it

Needs Node 22.13 or later (`.nvmrc`).

```bash
npm install
```

```bash
npm run dev
```

Open http://localhost:3000 and log in with the password `admin`. The first boot creates `data/hris.db` and loads demo data: 12 employees, 30 days of attendance, leave requests and holidays, all dated relative to today.

## Before real use

Set two environment variables (see `.env.example`):

| Name | Purpose |
|---|---|
| `ADMIN_PASSWORD` | The single shared HR admin password |
| `SESSION_SECRET` | Key for signing the session cookie |

In development the app falls back to `admin` and a fixed secret and shows a warning banner. In production it refuses every login until both are set.

Then start with an empty database: `npm run db:empty`, log in, and fill in Settings (company name, departments, positions, schedules, leave types, holidays) before adding employees.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` then `npm run start` | Production build and server |
| `npm run test` | Rule tests, on an in-memory database |
| `npm run lint` | Lint |
| `npm run db:reset` | Delete the database and load the demo data again |
| `npm run db:empty` | Delete the database and create the tables only (for checking empty states) |

Restart the server after `db:reset` or `db:empty`.

## Where things are

| Path | What |
|---|---|
| `lib/attendance.ts` | Late and undertime, the status of one employee on one date, the status grid |
| `lib/leave.ts` | Leave days, balances (always calculated, never stored), approve, deny, cancel |
| `lib/reports.ts` | The monthly attendance summary and its CSV |
| `lib/import.ts`, `lib/csv.ts` | Attendance CSV import, CSV reading and writing |
| `lib/employees.ts`, `lib/settings.ts`, `lib/dashboard.ts` | Records, reference data, dashboard numbers |
| `lib/db.ts`, `lib/db-core.ts`, `lib/schema.ts`, `lib/seed.ts` | Connection, helpers, tables, demo data |
| `lib/session.ts`, `lib/auth.ts`, `middleware.ts` | Signed session cookie, login lockout, route protection |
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
