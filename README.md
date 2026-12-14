# Villa Wellsha booking

Online booking for Villa Wellsha Events and Staycation: packages, availability by hall and room
with preparation time, GCash-reference payments, a private booking page for each guest, and a
staff console at `/admin`. Built from `SPEC.md` in this folder.

## Database change (read first)

The spec asked for SQLite (`node:sqlite`, file `data/villa.db`). The owner changed this during the
build because the app will run on Vercel, which has no writable disk. The data layer is now
**Postgres**:

- **Production**: when `DATABASE_URL` is set, the app connects with postgres.js (meant for the
  Supabase transaction pooler: prepared statements off, at most 3 connections).
- **Tests and local development**: when `DATABASE_URL` is not set, the app uses PGlite, a Postgres
  that runs inside Node. Tests use an in-memory database; local development stores it in `data/pg/`.
- All tables live in their own schema, `booking` by default (`DB_SCHEMA`). The `public` schema is
  never touched. The schema is created only when it is missing; reset scripts drop the tables inside
  it, never the schema itself.
- Every write transaction starts by taking one advisory lock, so two bookings can never be checked
  and written at the same time. This replaces SQLite's `BEGIN IMMEDIATE`.

**The hosted Postgres connection has not been exercised.** No `DATABASE_URL` was available during
the build; everything was run and tested on PGlite only.

## Run it

Needs Node 22.13 or newer.

```bash
npm install
cp .env.example .env.local     # then fill in ADMIN_PASSWORD and SESSION_SECRET
npm run seed                   # six packages, sample bookings and two blocks
npm run dev                    # http://localhost:3204
```

Production: `npm run build && npm run start` (port 3204).

The local PGlite database can be opened by one process at a time. Stop the server before running
`npm run seed` or `npm run db:empty`, then start it again.

A new database starts empty (settings only): the site then says there is nothing to book yet and
the dashboard tells staff to seed or add packages. Nothing is seeded automatically.

## Environment variables

| Name | Purpose |
| --- | --- |
| `ADMIN_PASSWORD` | The single staff password. There is no default; login is refused until it is set. |
| `SESSION_SECRET` | Long random string that signs the admin cookie. Required. |
| `NEXT_PUBLIC_SITE_URL` | Public address of the site, used to build the guest's booking link. |
| `DATABASE_URL` | Postgres connection string. Leave unset to use local PGlite. Never logged. |
| `DB_SCHEMA` | Schema for this app's tables. Default `booking`. |
| `ALLOW_REMOTE_RESET` | Must be `1` for `seed` or `db:empty` to run against a `DATABASE_URL`. |

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js on port 3204. |
| `npm run seed` | Empties this app's tables, then loads the packages and fictional sample bookings. |
| `npm run db:empty` | Empties this app's tables and leaves only default settings. |
| `npm run photos` | Regenerates the placeholder images in `public/photos/`. |
| `npm run test` | Vitest: availability, pricing, booking, payment, seed, login and package rules. |
| `npm run lint` | ESLint. |

To seed the hosted database once: `ALLOW_REMOTE_RESET=1 DATABASE_URL=... npm run seed`. This
deletes every booking in the `booking` schema first.

## What the owner must confirm or supply

These are placeholders, editable in `/admin/settings` and `/admin/packages` unless noted:

- GCash number and account name (placeholder `0917 000 0000`).
- Which package uses which hall, and how many guest rooms there are (set to 3).
- Preparation time between bookings (120 minutes).
- Overnight Room fee for each guest above two (₱500).
- Deposit percent, days before the date when full payment is required, damage deposit, how far
  ahead guests may book.
- House rules, offers, occasion list and package inclusions are placeholder wording that restates
  the facts in the spec (`content/site.ts` and the seed).
- Real photos. `public/photos/` holds generated neutral placeholders labelled "Photo to come".

## Deviations from the spec, with reasons

- **Postgres instead of SQLite**, as above (owner's decision). The database lives in `data/pg/`
  locally instead of `data/villa.db`. The failed-login lockout is kept in a table rather than in
  memory, because serverless instances do not share memory.
- **UI components are hand-written** in the shadcn style (`components/ui/`); the shadcn CLI could
  not be used in the build environment.
- **Repeat submissions**: when the same guest submits the same booking again within 30 minutes, no
  second booking is made and the guest is sent to the first one. Because only a hash of the link is
  stored, this issues a new link and the earlier one stops working.
- **Staff bookings** follow the same availability rules and the same "how far ahead" limit as
  guests. A cash first payment always confirms the booking. Payments recorded by staff count at
  once.
- **Messages after staff actions**: after verifying or rejecting a payment the page updates in
  place (the row changes state) rather than showing a separate notice.
- **GCash reference field** opens the number keyboard on phones; letters are still accepted.
- **Calendar with a package chosen** shows a day as "Some slots taken" when only some of that
  package's slots are free.
- **Public pages use plain links and plain `<img>` tags** (sized and formatted by Next's image
  optimiser) instead of `next/link` and the client image component, to keep the phone performance
  score high.
- **Staff can add new packages**, not only edit the six. Packages and time slots that already have
  bookings are switched off rather than deleted.
- **Nothing is seeded on first start**; run `npm run seed`.

## Privacy and safety notes

- The guest's link token is stored only as a SHA-256 hash. Guest names, mobile numbers, tokens and
  GCash references are never written to the server log.
- `/admin` and `/booking/...` send `X-Robots-Tag: noindex`.
- Every admin page and every admin action checks the signed session cookie.
