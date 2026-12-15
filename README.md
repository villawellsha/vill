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
| `ALLOW_REMOTE_RESET` | Must be `1` for `seed`, `db:empty` or `suite:demo` to run against a `DATABASE_URL`. |
| `SUITE_*`, `CRON_SECRET` | Links to the other five systems. All optional; see "Suite links" below. |

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` / `build` / `start` | Next.js on port 3204. |
| `npm run seed` | Empties this app's tables, then loads the packages and fictional sample bookings. |
| `npm run db:empty` | Empties this app's tables and leaves only default settings. |
| `npm run suite:demo` | Empties this app's tables, then loads the demo data that agrees with the other five systems' demos. See "Suite links". |
| `npm run photos` | Regenerates the placeholder images in `public/photos/`. |
| `npm run test` | Vitest: availability, pricing, booking, payment, seed, login and package rules, the suite links, and the shared kit's own tests. |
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

## Suite links

Built from `SPEC-07-INTEGRATION.md`, `SUITE-NOTES.md` and `SUITE-CONTRACT.md`. This app is `book`
in the suite. The shared code is in `lib/suite/` (a copy of the suite kit, unchanged; do not edit it
here). **With every `SUITE_URL_*` unset the app works on its own exactly as before**: the original
tests pass unchanged, no page makes an outbound request, and nothing is queued.

### Variables

| Name | Purpose |
| --- | --- |
| `SUITE_SECRET` | Signs requests between the apps. Same value in all six. At least 32 characters. |
| `SUITE_SESSION_SECRET` | Signs the launcher's hand-over token and the suite session cookie. Same value in all six; must differ from `SUITE_SECRET`. |
| `SUITE_URL_BOOK` | This app's own public address. |
| `SUITE_URL_STOCK` | Inventory. Booking events are sent here; "Supplies used" is read from here. |
| `SUITE_URL_HR` | HR. "On leave today" and the staff name picker are read from here. |
| `SUITE_URL_KPI` | Dashboard and launcher ("All systems"). |
| `SUITE_URL_SITE`, `SUITE_URL_SHOP` | Never called by this app; shown on the status page only. |
| `SUITE_BYPASS_STOCK`, `SUITE_BYPASS_HR`, `SUITE_BYPASS_KPI` | Deployment-protection bypass secret of that neighbour, if it is protected. Secret; never logged, never sent to the browser. |
| `CRON_SECRET` | Vercel sends it as a Bearer token to `/api/suite/cron`. |

### The daily job

`vercel.json` runs `GET /api/suite/cron` once a day at 18:15 UTC (2:15 AM in Manila). It sends
anything still waiting in the outbox and clears old records. Events are normally sent straight
after the action that caused them; the daily job is the safety net.

### Signing in

- The app's own password login still works and counts as **Owner**.
- A person who comes from the launcher gets a suite session (cookie `suite_session`, 12 hours).
  `GET /api/suite/enter?t=...` checks the 60-second single-use token and sends the person to
  their first page.
- Roles, enforced in the middleware, on every page and in every server action (`lib/access.ts`):

| Role | May open |
| --- | --- |
| Owner | Everything, including Packages, Settings and `/integration`. |
| Manager | Everything except Packages, Settings and `/integration`. |
| Staff | `/admin/today` only: today's and tomorrow's bookings, read-only, no mobile, email, prices or payments. |

A page a role may not open sends the person to their own first page in this app (all three roles
have one here). A bad or expired launcher link goes back to the launcher. "Sign out" clears both
sessions and returns a suite user to the launcher.

### What this app offers the others

All answers are JSON. Every one needs a request signed by the named caller; anything else gets 401 or 403.

| Endpoint | Caller | Answer |
| --- | --- | --- |
| `GET /api/suite/health` | any suite app | `{"app":"book","version","time"}` |
| `GET /api/suite/packages` | `site` | `{"packages":[{"code","name","group","summary","inclusions":[...],"min_guests","max_guests","price_text","slots":[{"label","start","end","ends_next_day"}],"book_url"}]}`. Active packages only, in display order; `group` is `celebrate` or `stay`; `price_text` is the same price wording the site shows. |
| `GET /api/suite/availability?date=YYYY-MM-DD` | `site` | `{"date","packages":[{"code","name","available","book_url"}]}`. Uses the same rules as the guest's booking form, so today, past dates and dates too far ahead are all `false`. A bad date is 400. |
| `POST /api/suite/enquiries` | `site` | Body `{"name","mobile","occasion","preferred_date" (or null),"guests" (or null),"message"}`. Answers 201 `{"ok":true}`, or 422 with a plain reason. The same enquiry sent twice within 10 minutes is stored once. |
| `GET /api/suite/kpi?week=YYYY-MM-DD` | `kpi` | `{"week","complete","values":{...}}`; `week` must be a Monday (else 400). Metrics below. |
| `GET /api/suite/summary` | `kpi` | `{"line"}`, e.g. `"2 payments to verify · 1 new enquiry"`; empty line when there is nothing to do. |
| `POST /api/suite/events` | any suite app | This app listens for no events of its own; only the kit's built-in `suite.test` is accepted. |
| `GET /api/suite/cron` | Vercel | The daily job. |

Weekly figures (`values`), Monday to Sunday in Manila time, money in pesos:

| Key | Meaning |
| --- | --- |
| `revenue` | Agreed price of confirmed or completed bookings whose date falls in the week. |
| `cash_collected` | Payments verified in the week (deposit, balance, full payment) less refunds. Damage deposits and credits are not counted. |
| `enquiries` | Enquiries received. |
| `reservations` | Bookings made (any status). |
| `confirmed` | Bookings whose first payment was verified in the week. |
| `bookings_held` | Confirmed or completed bookings whose date falls in the week. |
| `weekend_slots_pct` | Friday to Sunday slots with a confirmed or completed booking, out of active slots x 3, one decimal. Left out when there are no active slots. |
| `cancellations` | Bookings cancelled in the week. |
| `overdue_balances` | Bookings whose balance or damage deposit was still unpaid when it fell due (24 hours before the start), where that moment is in the week and has passed. |

`complete` is true once the week has ended in Manila.

### What this app sends

To `stock` only, queued in the same transaction as the change and sent after the response:

| Event | When |
| --- | --- |
| `booking.confirmed` | The first payment is verified, or staff make a booking that is paid at once. |
| `booking.cancelled` | A booking that had been confirmed is cancelled. (A booking cancelled before it was ever confirmed was never announced, so nothing is sent.) |
| `booking.completed` | Staff mark the booking completed. |
| `booking.changed` | Defined, but this app has no "change a booking" feature yet, so it is never sent. |

Payload, exactly these fields and nothing about the guest:

```json
{"code":"VW-2612-0002","date":"2026-12-15","start":"16:00","end":"22:00","ends_next_day":false,"package":"Function Room A","guests":40,"status":"confirmed"}
```

No event and no answer above contains a guest's name, mobile number, email or payment reference
(`tests/suite-privacy.test.ts` checks every one of them against the seeded guests).

### What this app reads

| Read | Where it shows | Shape expected |
| --- | --- | --- |
| `stock` `GET /api/suite/bookings/costs?codes=CODE` | Booking page, "Supplies used: ₱..." with a link to inventory (Owner and Manager; confirmed and completed bookings). | `{"costs":[{"code","value_centavos","movements","url"}]}`; the link is used only when it points into `SUITE_URL_STOCK` |
| `hr` `GET /api/suite/on-leave?date=YYYY-MM-DD` | Calendar day view, "On leave today: N" and the names. | `{"on_leave":[{"display_name"}]}` (other fields ignored) |
| `hr` `GET /api/suite/staff` | Name picker "Taken by" on the staff booking form and "Handled by" on Enquiries. Kept for one hour. | `{"staff":[{"display_name"}]}` (other fields ignored) |

### When a neighbour is down

Nothing here waits on a neighbour, and no page fails because of one.

- **Inventory down**: events stay in the outbox and are retried (after the next action, and by the
  daily job) until they arrive. After the last retry they are marked failed; Owner and Manager then
  see a red banner on every console page, and the Owner can retry from `/integration`. The booking
  page shows the last figure it has with its time, or a calm amber note that inventory did not
  answer and that nothing is wrong with the booking.
- **HR down**: the day view shows the last list it has with its time, or an amber note. The name
  picker becomes a plain text box.
- **Dashboard down**: the "All systems" link still points to it; this app is otherwise unaffected.
- **Address not set**: that feature is simply absent (no card, no line, no banner, nothing queued).

### `/integration` (Owner only)

Shows the settings problems (never the secrets), each neighbour's health, the outbox and inbox
counts, failed events with their reason, "Retry now" and "Send a test".

### Enquiries

`/admin/enquiries` lists enquiries from the website with status (new, replied, booked, closed),
notes and who handled it. "Start a booking" opens the staff booking form with the name, mobile,
occasion, date and guest count filled in; saving that booking links it to the enquiry and marks
the enquiry booked. The dashboard nav shows the count of new enquiries.

### Demo data

`npm run suite:demo` empties this app's tables and loads the usual fictional sample bookings, with
HR's fictional staff (Liza B., Ana D., Ramon V.) on the staff bookings, six fictional enquiries, and
an empty outbox. Inventory's demo refers to these bookings by code and date and works the codes
out with this app's own rule, so **run all the demos on the same day**. It never runs with
`NODE_ENV=production`, and refuses a `DATABASE_URL` unless `ALLOW_REMOTE_RESET=1`.

### Choices the spec left open

- Columns added: `bookings.staff_name`, `bookings.cancelled_at`; tables `enquiries` and the kit's.
- Staff see the guest's name and the note for today's and tomorrow's bookings, never the mobile
  number, email, prices or payments.
- The enquiry's mobile number is accepted as typed (any non-empty text up to 40 characters); staff
  correct it when they start the booking.
- The summary line also mentions new enquiries.
- Packages with no active time slot are listed with `"slots": []` and are never available.

## Privacy and safety notes

- The guest's link token is stored only as a SHA-256 hash. Guest names, mobile numbers, tokens and
  GCash references are never written to the server log.
- `/admin` and `/booking/...` send `X-Robots-Tag: noindex`.
- Every admin page and every admin action checks the signed session cookie.
