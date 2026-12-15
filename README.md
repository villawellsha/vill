# Villa Wellsha KPI dashboard

One screen that tells the owner whether the week was good: booking revenue, costs, the
enquiry-to-booking pipeline and operations figures, entered by hand each week or imported from CSV,
shown against targets with week-on-week change and consecutive-week alarms. Built from `SPEC.md`.

> **Stack change from the spec.** The spec says `node:sqlite`. The owner has since decided the app
> runs on Vercel, which keeps no files, so the data lives in **Postgres (Supabase)**. Everything else
> in the spec stands. Locally and in tests the same SQL runs on **PGlite** (Postgres compiled to
> WASM), so a fresh clone still boots and seeds itself with no account and no server.

**All seeded numbers and targets are invented placeholders, not the villa's real figures.** Run
`npm run db:empty`, set real targets on the Metrics page, and start entering.

## Run it

```bash
npm install
npm run dev          # http://localhost:3206, owner password "admin" in development
```

Node 22.13 or later. With no `DATABASE_URL` the app keeps its data in `data/pg/` (git-ignored) and,
the first time, loads 26 weeks of placeholder data ending at the last completed week.

For production: `npm run build && npm run start` with the variables below set.

## Environment variables

| Name | Purpose |
|---|---|
| `ADMIN_PASSWORD` | Owner: full access |
| `VIEWER_PASSWORD` | Viewer: can open the dashboard and the review only. Unset = no viewer login |
| `SESSION_SECRET` | Signs the session cookie (HMAC-SHA256) |
| `DATABASE_URL` | Postgres connection string (Supabase transaction pooler). Unset = local PGlite in `data/pg/` |
| `DB_SCHEMA` | Schema holding this app's tables. Default `kpi`. Never `public` |
| `ALLOW_REMOTE_RESET` | Must be `1` for `db:reset` / `db:empty` to touch a `DATABASE_URL` database |

Login is refused when the two passwords are identical, and in production until `ADMIN_PASSWORD` and
`SESSION_SECRET` are set. See `.env.example`.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js on port 3206 |
| `npm run test` | Vitest, on an in-memory PGlite database |
| `npm run lint` | ESLint |
| `npm run db:reset` | Empties the app's own schema and loads the placeholder data again |
| `npm run db:empty` | Empties the app's own schema: metric definitions only, no entries |
| `npm run suite:demo` | Demo data for the six-app suite: the placeholder weeks, the suite's seven metrics, and the last completed week left for the automatic pull. Refuses `NODE_ENV=production` always, and a `DATABASE_URL` unless `ALLOW_REMOTE_RESET=1` |

Stop the local server before `db:reset` or `db:empty` (PGlite allows one process at a time) and
start it again afterwards. The scripts drop the tables and functions inside the app's schema; they
never drop the schema and never touch another one.

## Suite links

The dashboard is one of six Villa Wellsha systems (SPEC-07). It hosts the staff **launcher** at
`/suite`, and it **pulls** its weekly figures from the booking, inventory, shop and HR systems.
Every link is optional: with no `SUITE_URL_*` set the dashboard behaves exactly as described above
and never makes an outbound request.

### Variables

| Name | Purpose |
|---|---|
| `SUITE_SECRET` | Signs requests between the apps (HMAC-SHA256). Same value everywhere, 32 characters or more. Unset = nothing is sent and every incoming suite request is refused |
| `SUITE_SESSION_SECRET` | Signs the suite sign-in cookie and the launcher's links. Same value everywhere, different from `SUITE_SECRET` |
| `SUITE_URL_BOOK`, `_STOCK`, `_SHOP`, `_HR`, `_SITE` | Base address of each app. Unset = that app has no tile, is never asked, and its metrics are not created |
| `SUITE_URL_KPI` | This app's own public address (the other apps send people back to `…/suite`) |
| `SUITE_BYPASS_<APP>` | Optional. Sent as `x-vercel-protection-bypass` to an app behind Vercel Authentication. A secret |
| `CRON_SECRET` | Lets Vercel Cron call `/api/suite/cron` |
| `SUITE_OWNER_PASSWORD`, `SUITE_MANAGER_PASSWORD`, `SUITE_STAFF_PASSWORD` | The launcher's three passwords. All three must be set and different, otherwise suite sign-in is switched off and the launcher says why |

All are server-side only.

### The launcher (`/suite`)

A person chooses their name (from the HR staff list, remembered for 1 hour; "Other" and free text
when they are not on it or HR does not answer) and types one password, which decides the role.
Five wrong passwords from one IP lock sign-in for 15 minutes (the same table and count as the
dashboard's own login). Each role sees one tile per app it may open:

| Role | Tiles | In this dashboard |
|---|---|---|
| Owner | Bookings, Supplies, Shop, HR, Dashboard | Owner |
| Manager | Bookings, Supplies, Shop, Dashboard | Viewer (dashboard and review, read only) |
| Staff | Bookings, Supplies | No access: sent back to the launcher |

A tile's link is `/suite/open/<app>`. The 60-second, single-use token is made at that moment and
the browser is sent to `<app>/api/suite/enter?t=…`; nothing is made when the page is drawn. Each
tile shows the neighbour's one-line summary (`GET /api/suite/summary`, 3-second limit, remembered
for a minute); when the neighbour does not answer the tile says so in amber, shows the last line
with its time, and still opens. Logging out clears the suite cookie on this app; an app already
opened keeps its own 12-hour cookie until the person logs out there.

The dashboard's own two-password login at `/login` keeps working and wins when both sessions are
present. Middleware and every server action accept either session.

### The weekly pull

- For each linked source app the dashboard calls `GET <app>/api/suite/kpi?week=YYYY-MM-DD` (signed)
  and expects `{"week":"2026-12-07","complete":true,"values":{"revenue":64000,…}}`.
- Keys taken from each app (anything else in an answer is ignored): **book** `revenue`,
  `cash_collected`, `enquiries`, `reservations`, `confirmed`, `bookings_held`, `weekend_slots_pct`,
  `cancellations`, `overdue_balances`; **stock** `direct_costs`, `shop_cogs`, `losses_value`,
  `low_stock_items`; **shop** `shop_revenue`, `shop_orders`; **hr** `attendance_pct`, `late_count`.
  Staff pay, utilities, marketing and other expenses have no source and stay typed by hand.
- **A typed or imported value is never overwritten.** A pull writes or replaces only entries whose
  source is `auto`. The latest automatic figure is kept beside a typed one (`auto_values`); the entry
  page shows it ("automatic: ₱64,000") with **Use automatic**. Typing over an automatic value makes
  it a manual one.
- A key the app leaves out is missing for that week, never zero. An answer with `complete: false`,
  another week, or a value that is not a number of zero or more is not stored.
- **When:** Vercel Cron calls `/api/suite/cron?job=pull` on Sunday 22:00 UTC (Monday 6:00 AM in
  Manila) and Monday 04:00 UTC (12:00 noon); the job asks only the apps that have not answered for
  the week just ended, so the second run retries what failed. If both were missed, the pull runs
  after the response the next time the Owner opens the dashboard or the entry page. **Fetch now**
  on the entry page pulls any past week again. `vercel.json` also has the daily delivery run
  (`/api/suite/cron`, 18:15 UTC).
- Each attempt is recorded per week and app (`suite_pulls`). The review says how many of the week's
  values were automatic.

### When a neighbour is down

Nothing fails. A source app that does not answer within 3 seconds leaves its metrics missing for
that week, and the amber notice says why ("No data for Booking revenue this week: booking system did
not answer"); figures fetched earlier stay. The launcher shows the remembered staff list and
summaries with their time, or asks for a typed name. `/integration` (Owner) shows each neighbour's
last health check, a clock-difference warning, queued and failed events with **Retry now**, and
**Send test**; a red banner sits in the header while any event has failed.

### Endpoints this app answers

`GET /api/suite/health` (signed, any suite app) → `{"app":"kpi","version":"0.1.0","time":"2026-12-15T13:05:00+08:00"}` ·
`POST /api/suite/events` (signed; only the built-in `suite.test` is accepted, the dashboard receives no events) ·
`GET /api/suite/cron[?job=pull]` (`Authorization: Bearer $CRON_SECRET` or a signature) →
`{"ok":true,"sent":0,"deferred":0,"failed":0,"job":"done"}` · `GET /api/suite/enter?t=…` (browser).

### Decisions where SPEC-07 left a gap

1. **The seven new metrics are created when their source app is linked** (its `SUITE_URL_*` is set),
   not on a stand-alone dashboard, so an unlinked dashboard is exactly the one SPEC-06 describes.
   They start with no target and placement "none": set those on the Metrics page.
2. **Shop cost of goods and stock losses are under Operations, not Costs**, so the cost stack keeps
   comparing booking costs with booking revenue (the shop is reported separately).
3. **A source app that answered before and is down now** keeps its earlier automatic values; the
   failed attempt is recorded and shown on the entry page.
4. **The lazy pull retries only apps with no record for the week.** A recorded failure waits for the
   noon job or "Fetch now", so a neighbour that is down is not asked again on every page load.
5. **The launcher's sign-in page lists staff display names before anyone has signed in**, because
   the name is chosen at login (section 5). Only the display name ("Maria S.") is used.
6. Suite server actions live in files named `suite-actions.ts`; `tests/suite-actions.test.ts` fails
   if one is added without being covered, as `tests/roles.test.ts` does for the original actions.

## How it is put together

- `lib/kpi/` holds all the maths as pure functions: `weeks`, `derived`, `series` (values, targets,
  change, versus target, monthly), `alarms`, `review`, plus `charts` (ready-to-draw props), `spark`
  (sparkline geometry) and `format`. Pages and chart components do no calculation.
- A missing value is `null` everywhere and is drawn as a gap, an amber marker or "—". It is never
  turned into zero.
- `lib/db-core.ts` is the small database interface; `lib/db-postgres.ts` (postgres.js) and
  `lib/db-pglite.ts` implement it. Every write transaction first takes
  `pg_advisory_xact_lock(3206)`. On connect the app looks the schema up in `pg_namespace` and creates
  it only when missing.
- Login lockout (5 failures, 15 minutes) is a table, because a serverless host runs several copies.
- UI components in `components/ui/` are hand-written in the shadcn/ui style (the shadcn registry
  was not reachable from the build machine). Charts are Recharts 3.
- Roles: middleware keeps a viewer on `/` and `/review`; every data-changing server action also
  checks the cookie and role itself (`lib/action.ts`), and `tests/roles.test.ts` fails if a new
  action is added without being covered.

## Decisions where the spec left a gap

1. **Postgres instead of `node:sqlite`** (owner's decision, above). Values are `double precision`;
   the Monday rule is a `CHECK` on `week_start`; a trigger refuses entries for derived metrics.
2. **Default week on the entry page:** the last completed week while it is not fully entered,
   otherwise the week in progress. The week in progress may be entered; later weeks may not.
   Note that one entry in the week in progress makes it the dashboard's "latest week" (assumption 5).
3. **Change from zero:** a percentage is impossible, so the plain difference is shown ("+2").
4. **Monthly figure of a derived metric** uses the monthly sums of its inputs exactly as the spec
   says, even if one input is missing in some week. Its monthly target is the mean of the weekly targets.
5. **"No data" notices** list entered metrics. A derived metric gets its own notice only when its
   inputs were entered and it still cannot be calculated (divisor is zero).
6. **Cost stack:** a week's total and surplus are shown only when every cost metric was entered.
7. **Review lists** show the five biggest improvements and declines (ranked by relative size of the
   change) and count the rest, so the page fits one A4 sheet. "Cleared" means back on target, not
   merely missing.
8. **CSV template** leaves the value column empty: an untouched row is rejected as empty rather than
   imported as an invented number. Rows for archived metrics are rejected.
9. **Deleting metrics:** a metric with no data can be deleted; one with data is archived.
10. **Per-week overrides** may be set for future weeks (a peak week is planned ahead).
11. **Sparklines and the funnel** are plain SVG/HTML drawn from precomputed props; the revenue
    chart, cost stack and alarm charts are Recharts.
12. **Seed story:** enquiries were in alarm two weeks before the reference week and recover in the
    reference week, so "Cleared this week" has something to show on first boot.
