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

## What is built (phase A: build steps 1 to 3)

- Sign up, sign in, sign out, reset password (Supabase Auth, email and password).
- `rentals.profiles`, made by a trigger for every new login, always as `tenant`. Five roles plus `hr_role`.
- Route protection by role for `/account`, `/admin`, `/staff`, `/admin/hr` (rules in `lib/auth/access.ts`),
  checked in `proxy.ts`, again in each page, and enforced by Row Level Security on every table.
- `/admin/users`: an admin changes a person's role and HR role.
- `/admin/settings`: fees, hold lengths, grace days, business details (defaults of SPEC §12.1).
- `/notifications`: in-app notifications. `notify()` (`lib/notify`) writes them and sends email when a
  provider is configured; a de-duplication key makes a repeated message a no-op.
- `audit_log`: append-only, enforced by trigger.
- Storage buckets `rentals-public` and `rentals-private` with policies.
- `/api/cron`: secret check and the ordered job list of SPEC §8.3, with no jobs registered yet.

## Database

Migrations are plain SQL in `supabase/migrations/`, applied in file-name order. Every object is in schema
`rentals` (the schema itself already exists), each file can be applied twice, and none reads another
app's schema.

| File | Adds |
|---|---|
| `0001_profiles.sql` | `profiles`, sign-up trigger on `auth.users`, role helper functions, policies |
| `0002_audit_log.sql` | `audit_log`, append-only triggers, `audit_write()`, policies |
| `0003_role_changes.sql` | last-admin guard, role-change audit trigger, `admin_set_role()` |
| `0004_settings.sql` | `settings` with defaults, `set_settings()`, policies |
| `0005_notifications.sql` | `notifications` with the de-duplication constraint, policies |
| `0006_properties_property_staff.sql` | minimal `properties` (id, name), `property_staff`, `is_assigned_to()`, policies |
| `0007_storage.sql` | buckets `rentals-public`, `rentals-private`, policies on `storage.objects` |

### Making the first admin

Everyone signs up as a tenant, and only an admin can change a role, so the first admin is made by hand.
After that person has signed up and confirmed their email, run this once in the Supabase SQL editor,
with their address:

```sql
update rentals.profiles set role = 'admin' where lower(email) = lower('owner@example.com');
```

It must report `UPDATE 1`. The change is written to `rentals.audit_log` like any other role change (with no
actor, because it was not made from the app). Every later role change is made on `/admin/users`.
The database refuses to remove the last admin.

### Staff accounts

There is no service-role key, so an admin cannot create a login for someone else. A staff member or
caretaker signs up like anyone, then an admin sets their role on `/admin/users`.

### Supabase Auth settings this app expects

- Site URL: the value of `NEXT_PUBLIC_SITE_URL`.
- Redirect URLs: `<site>/auth/callback` (used by the confirmation and reset emails).
- Email confirmation: on.

## Layout

`app/` routes · `components/` hand-written UI · `lib/<module>/` rules (`auth`, `settings`, `notify`,
`storage`, `cron`, `db`, `supabase`) · `proxy.ts` session refresh and route protection ·
`supabase/migrations/` schema and policies · `tests/` unit and policy tests.

## Deployment

Vercel, region `sin1` (`vercel.json`). The scheduled route runs once a day at 18:00 UTC (02:00 in
Manila); it is written to be correct at any frequency. Migrations are applied to the hosted project by
the operator, in file-name order.
