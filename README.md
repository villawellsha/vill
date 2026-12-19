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

## What is built (phase B: build steps 4 to 6)

- `/admin/inventory`: owners, properties, units, beds and photos, for staff and admins. A caretaker sees
  only the properties they are assigned to, and cannot change anything there. Photos are made smaller in
  the browser (1600 px, plus a 480 px thumbnail) and uploaded straight to the `rentals-public` bucket.
- Status rules 2 to 9 live in the database. A status changes only through `rentals.status_apply()`
  (used by triggers) or `rentals.set_status()` (by hand: staff or admin, four statuses, always with a
  reason, refused while a lease is active or a hold is live). Every change is written to `status_log`.
  A unit rented by the bed takes its status from its beds.
- `leases` and `reservations` exist only as far as the status rules need them (id, unit or bed, status,
  timestamps, and the one-active-per-unit and one-live-hold-per-unit unique indexes). Build steps 8 and
  9 add the rest with new migrations. No screen writes to them yet.
- Public site: `/` and `/search` (area, type, price range, move-in date; list and map), `/areas/<slug>`,
  `/listings/<id>` (photos, description, house rules, cost to move in), `/favorites` for signed-in
  people.
- The cost to move in is computed in one place, `rentals.move_in_cost_breakdown()`, and read through
  `rentals.move_in_cost(unit, bed)`. Checkout will use the same function.

## What is built (phase C: build steps 7 to 9)

### Step 7: leads and viewings (rule 51)

- A listing page's "Ask a question" (`/listings/<id>/ask`) and "Schedule a viewing" (`/listings/<id>/viewing`)
  are open to everyone, signed in or not. A visitor has no privilege on the tables: the forms go through
  `rentals.submit_inquiry()` and `rentals.book_viewing()`, which check that the place is on show, that the
  privacy notice was agreed to, and a rate limit (five messages an hour per email address or mobile number).
- `/admin/leads` is the inquiry board for staff and admins: every inquiry by stage, add a walk-in or a
  phone call, assign it, move it on. An inquiry only moves forward (New, Contacted, Viewing, Applied);
  Lost needs a reason; Won is set only by a lease activation.
- `/admin/leads/viewings` is the viewing calendar: times per property with a capacity, who is booked, and
  what happened. A time takes no more bookings than its capacity, and one person (same login, email or
  mobile number) cannot hold two viewings at the same time. Both are enforced by a trigger on every path.
- A visitor without a login gets no message from this site after sending a form, and the page says so:
  notifications are tied to a login. Staff are notified in the app (and by email when email is configured).

### Step 8: applications and staff holds (rules 13, 48, 50)

- **Apply** on a listing (`/listings/<id>/apply`) needs a login. The form asks for a move-in date, months, number of people, employer or school, and an optional photo or scan of an ID. The ID goes from the browser straight to the private bucket under the applicant's own folder (`<user id>/ids/<random>.<ext>`); only that person and office staff can open it, through a link that lasts 10 minutes.
- Rule 13: one open application per person per unit or bed, held by two partial unique indexes. Applying moves the person's open inquiry about the same place to `applied`.
- **My applications** (`/account/applications`): status, add or replace the ID, withdraw. **My bookings** (`/account/bookings`): places held for the person, with the time the hold ends, and a cancel button.
- **Applications and holds** (`/admin/bookings`, office staff only): review, approve, or decline with a reason (rule 48). From an application, staff can **hold the place**: an `active` reservation with no fee, for the number of days in the `hold_days` setting unless another number (1 to 90) is typed. The place becomes Reserved and leaves the public site (rules 3 and 4). Declining or withdrawing the application, or cancelling or declining the hold, frees the place in the same transaction (rule 8).
- Rule 50: the scheduled job `expire_holds` ends holds past their time, frees the place and tells the applicant and the office once. It is safe to run twice.
- Every change to a reservation is written to `booking_events` by a trigger; that table cannot be edited.
- Approving sets the status only at this step; the tenant record and the draft lease join it in step 9. Paid reservations, the booking code and refunds arrive with steps 12 and 13.
- The applicant is told in the app (and by email when email is set up). When that cannot be done, the screen says so.

### What a visitor can see, and how fast a change shows

A visitor reads the database as `anon`. Row Level Security lets `anon` read a unit or bed only when it
is published and its status is Available, or Notice with a date it becomes free (rule 4), and column
grants leave out owner details, internal notes and unit codes. Public pages always read as `anon`,
even for a signed-in person, so there is one rule for what is public.

Public listing data is never cached: each page load asks the database. A status change therefore shows
on the next page load, whatever caused it, well inside the 60 seconds the rule allows. The page shell
(header, headings, form) is prerendered; only the listing data is fetched per request.

### The map

Leaflet with OpenStreetMap tiles; no API key, no account, no tracking script. The map code is loaded only
on pages that show a map, and only when at least one result has a map point. Showing a map makes the
visitor's browser fetch tile images from `tile.openstreetmap.org`.

### Sample data for local work

`scripts/dev-only-seed.sql` adds a few made-up properties, all named "(sample)". It refuses to run on a
database that has Supabase's system roles or that is not on this machine. It is never run by a
migration, the build or the tests' migration step. No migration contains business data.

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
| `0008_inventory.sql` | `owners`, full `properties`, `units`, `beds`, `unit_media`, publish and terms rules, policies |
| `0009_status.sql` | `status_log`, `status_apply()`, `set_status()`, derived status, minimal `leases` and `reservations` with the rule 7 unique indexes |
| `0010_public_site.sql` | visitor policies and column grants (rule 4), views `listings` and `listing_areas`, `search_listings()`, `move_in_cost()`, `favorites` |
| `0011_leads_viewings.sql` | `inquiries`, `viewing_slots`, `viewings`, the stage, capacity and overlap triggers of rule 51, `submit_inquiry()`, `book_viewing()`, `open_viewing_slots()`, policies |
| `0012_applications_holds.sql` | `applications` (rule 13 indexes), the rest of `reservations`, `booking_events`, `submit_application()`, review, approve and decline functions, `place_hold()`, `end_reservation()`, `expire_holds()`, policies |

From `0008` on, a migration is run by the app's own database role, one file per transaction. So it
does not touch `auth` or `storage`, and refers to `rentals.profiles` rather than `auth.users`. The tests
apply `0008` onward as that role too.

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
`storage`, `cron`, `db`, `supabase`, `inventory`, `listings`) · `proxy.ts` session refresh and route protection ·
`supabase/migrations/` schema and policies · `tests/` unit and policy tests.

## Deployment

Vercel, region `sin1` (`vercel.json`). The scheduled route runs once a day at 18:00 UTC (02:00 in
Manila); it is written to be correct at any frequency. Migrations are applied to the hosted project by
the operator, in file-name order.
