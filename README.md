# Triple R Rentals

One web application for a small rental business: houses, commercial spaces and beds.
The build spec is in [`docs/SPEC.md`](docs/SPEC.md), the module map in
[`docs/spec-00-master.md`](docs/spec-00-master.md), and the notes on how this deployment is
wired in [`docs/BUILD-NOTES.md`](docs/BUILD-NOTES.md). Where the notes narrow the spec, the notes win.

## Run it

Needs Node 22.13 or later.

```bash
npm install
cp .env.example .env.local   # then fill in what you have
npm run dev                  # http://localhost:3000
```

| Command | What it does |
|---|---|
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run lint` | ESLint |
| `npm run typecheck` | Generates route types, then `tsc --noEmit` |
| `npm test` | Vitest: unit tests, and database rule and policy tests on PGlite |

Tests need no network and no database: they start an in-memory Postgres (PGlite), create a small
stand-in for Supabase's `auth` and `storage` schemas, and apply every file in `supabase/migrations/`
unchanged.

## Environment variables

Every variable is read in [`lib/env.ts`](lib/env.ts) and listed in [`.env.example`](.env.example).

| Name | Where | Purpose |
|---|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | browser and server | Supabase API address |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | browser and server | Supabase publishable key (public by design) |
| `NEXT_PUBLIC_SITE_URL` | browser and server | Public address of this site, used in email links. Defaults to `http://localhost:3000` |
| `DATABASE_URL` | server only | Postgres connection for role `app_rentals` (bypasses Row Level Security). Used by `notify()`, the scheduled route and multi-table rules |
| `CRON_SECRET` | server only | `/api/cron` answers only to `Authorization: Bearer <secret>` |
| `EMAIL_API_KEY` | server only | Email provider key (Resend). Unset: notifications are in-app only, and the app says so |
| `EMAIL_FROM` | server only | The address email is sent from |

There is no service-role key in this deployment. `SUPABASE_SERVICE_ROLE_KEY` from SPEC §8.1 is
replaced by `DATABASE_URL`. The payment variables of SPEC §8.1 arrive with build step 12.

With Supabase variables missing the site still builds and runs; pages that need a sign-in say that
sign-in is not set up.

## How the server talks to the database

1. **As the signed-in person** — `lib/supabase/server.ts` (and `browser.ts`): the publishable key plus
   the person's cookie session, pinned to schema `rentals`. Row Level Security decides every row.
2. **Privileged** — `lib/db/privileged.ts`: postgres.js over `DATABASE_URL`. Server only, for work
   where the rule itself is the permission check.

## Layout

`app/` routes · `components/` hand-written UI · `lib/<module>/` rules · `supabase/migrations/` schema
and policies (plain SQL, applied in file-name order) · `tests/` unit and policy tests.

## Deployment

Vercel, region `sin1` (`vercel.json`). The scheduled route runs once a day at 18:00 UTC (02:00 in
Manila); it is written to be correct at any frequency. Migrations are applied to the hosted project by
the operator, in file-name order.
