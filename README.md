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

Stop the local server before `db:reset` or `db:empty` (PGlite allows one process at a time) and
start it again afterwards. The scripts drop the tables and functions inside the app's schema; they
never drop the schema and never touch another one.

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
