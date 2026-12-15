# Supplies and inventory

Stock you can trust for Villa Wellsha Events and Staycation: supplies in, supplies used, live quantities,
a shopping list when things run low, and a physical-count workflow. Built from `SPEC.md`.

> **Database change (owner's decision).** The spec says `node:sqlite`. The app is to run on Vercel,
> which keeps no files, so the data lives in **Postgres on Supabase** instead. Everything else in the
> spec stands. With no `DATABASE_URL` the app uses PGlite (real Postgres compiled to WASM) in
> `data/pg/`, so a fresh clone still boots and seeds itself with no cloud account.
> The hosted connection path (`lib/db-postgres.ts`) has **not** been exercised against a real
> Supabase database by the builder; only the PGlite path was run.

## Run it

Needs Node 22.13 or later.

```
npm install
npm run dev          # http://localhost:3000, seeded on first boot
```

In development with no env vars the passwords are `owner` and `staff` (a warning banner shows).
Type any name at login: it is what the ledger records as "who".

Production: `npm run build && npm run start`. Login is refused until `OWNER_PASSWORD` and
`SESSION_SECRET` are set, and refused entirely if the two passwords are the same.

## Environment variables

| Name | Purpose |
|---|---|
| `OWNER_PASSWORD` | Owner: everything |
| `STAFF_PASSWORD` | Staff: receive, use and count only. Unset = no staff login |
| `SESSION_SECRET` | Key for signing the session cookie (HMAC-SHA256) |
| `DATABASE_URL` | Postgres connection string (Supabase transaction pooler). Unset = local PGlite in `data/pg/` |
| `DB_SCHEMA` | Postgres schema holding this app's tables. Default `stock`. Never `public` |
| `ALLOW_REMOTE_RESET` | Must be `1` before `db:reset` / `db:empty` will touch a `DATABASE_URL` database |
| `PGLITE_DIR` | Optional: another folder for the local database |
| `SUITE_*`, `CRON_SECRET` | The links to the villa's other systems. All optional: see "Suite links" below |

See `.env.example`.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js |
| `npm run test` | Vitest, on an in-memory Postgres (PGlite) |
| `npm run lint` | ESLint |
| `npm run db:reset` | Drops this app's tables and loads the placeholder data again |
| `npm run db:empty` | Drops this app's tables and recreates them empty |
| `npm run suite:demo` | Drops this app's tables and loads demo data that agrees with the other five apps' demos (see "Suite links") |

The two `db:` scripts only ever touch the app's own schema, never drop the schema itself, and refuse to
run against `DATABASE_URL` unless `ALLOW_REMOTE_RESET=1`. For the local database, stop the server first
(PGlite is single-process), then start it again.

## The seeded data is a placeholder

The 36 items, 3 suppliers, names and 60 days of movements loaded on first boot are a **typical example,
not the villa's real stock**; the suppliers are marked "(fictional)". The app shows a "Sample data"
note while they are loaded. To start for real: `npm run db:empty`, then add categories, units,
suppliers and items.

## How the stock stays trustworthy

- Quantities are whole thousandths everywhere inside (`lib/qty.ts` converts at the edges).
  Average cost is rounded to 4 decimals; money values are whole centavos.
- Every stock change goes through `lib/stock.ts`, one transaction per posting. Each transaction
  starts with `pg_advisory_xact_lock`, the Postgres stand-in for `BEGIN IMMEDIATE`, so writers take turns.
- `movements` is immutable: Postgres triggers raise on `UPDATE`, `DELETE` and `TRUNCATE`.
- `/debug` replays the ledger and compares it with the cached quantity and average cost.
- The role and name on a movement come from the signed cookie, never from a form. Staff never
  receive a cost or value figure: the server nulls them before rendering.

## Suite links (SPEC-07)

This app is one of six (`site`, `hr`, `shop`, `book`, `stock`, `kpi`). Each keeps its own database;
everything between them is signed HTTPS JSON. **Every link is optional**: with every `SUITE_URL_*`
unset the app behaves exactly as `SPEC.md` describes, and no page makes an outbound request.
The shared code is `lib/suite/`, copied unchanged from `/home/user/apps/suite-kit` (its 97 tests run
with this app's own). The exact JSON is fixed by `/home/user/apps/SUITE-CONTRACT.md`.

### Variables

| Name | Purpose |
|---|---|
| `SUITE_SECRET` | Signs requests between apps. Unset = every `/api/suite/` request gets 401 and nothing is sent; `/integration` says so |
| `SUITE_SESSION_SECRET` | Signs the suite login. Must differ from `SUITE_SECRET`. Unset = only this app's own login works |
| `SUITE_URL_BOOK`, `_SHOP`, `_HR`, `_KPI` | Base address of each neighbour. Unset = that link is off |
| `SUITE_URL_STOCK` | This app's own address, used in the links it gives to `book` and `shop` (falls back to the address the request came in on) |
| `SUITE_BYPASS_<APP>` | Optional Vercel deployment-protection bypass value for that neighbour |
| `CRON_SECRET` | Lets Vercel Cron call `/api/suite/cron` |

### The cron, and how messages are delivered

There is no timer. A change another app must hear about is written to `suite_outbox` **in the same
transaction** as the ledger movement, then delivered right after the response is sent. Anything still
waiting is tried again whenever this app receives a signed request, when the owner opens
`/integration`, and once a day by the cron in `vercel.json` (`15 18 * * *` → `/api/suite/cron`).
Retries wait 1, 5, 15, 60 minutes, then 6 hours; after 7 days (or a 422 from the receiver) the message
is marked failed, a red banner appears in the header, and `/integration` (owner only) shows what
failed and why, with **Retry now** and a **Send test** per neighbour.

### When a neighbour is down

Nothing here fails. Messages wait in the queue and are delivered in order when it is back; an event
delivered twice is applied once (`suite_inbox`). Reads fall back to the last good answer with an
"as of" time: the login name picker keeps hr's last staff list; the reconciliation page says the shop
did not answer and switches its two buttons off until it does.

### What this app receives, sends and answers

| | |
|---|---|
| `POST /api/suite/events` from `book` | `booking.confirmed` / `.changed` / `.cancelled` / `.completed`, payload `{"code","date","start","end","ends_next_day","package","guests","status"}`. Kept in `bookings_ref`; any other field is ignored and never stored |
| `POST /api/suite/events` from `shop` | `order.placed` / `order.cancelled`, payload `{"code","lines":[{"sku","quantity"}]}` |
| sends to `shop` | `stock.changed`, payload `{"sku","delta","reason"}`; `delta` is a signed whole number, `reason` is `receipt`, `adjustment`, `count` or `reconciliation` |
| `GET /api/suite/bookings/costs?codes=A,B` (`book`; 1 to 50 codes, else 400) | `{"costs":[{"code","value_centavos","movements","url"}]}`; a code never heard of is left out, a known booking with nothing recorded has `0` and `0` |
| `GET /api/suite/items?sellable=1` (`shop`; anything else 400) | `{"items":[{"sku","name","unit","quantity","url"}]}` |
| `GET /api/suite/kpi?week=YYYY-MM-DD` (`kpi`; a Monday, else 400) | `{"week","complete","values":{"direct_costs","shop_cogs","losses_value","low_stock_items"}}`, whole pesos rounded half up |
| `GET /api/suite/summary` (`kpi`) | `{"line":"6 items low"}`, `""` when nothing is low |
| `GET /api/suite/health` (any suite app), `GET /api/suite/cron`, `GET /api/suite/enter?t=` | as in the contract |
| asks `hr` | `GET /api/suite/staff`, for the login name picker (remembered 1 hour) |
| asks `shop` | `GET /api/suite/variants?linked=1`, for the reconciliation page (always asked afresh) |

The comma in `codes=A,B` may be sent as it is or as `%2C`: Next re-encodes the query before the route sees it, and the kit's guard (fixed in `suite-kit` and in this copy) checks the signature against both forms.

### One login

`/api/suite/enter?t=…` takes the launcher's single-use token and sets this app's own suite session
cookie. Middleware and every server action accept **either** that or this app's own login. The name on
every movement comes from the session.

| Suite role | Here |
|---|---|
| Owner | Owner |
| Manager | Owner, without cost corrections, the ledger check (`/debug`) and `/integration` |
| Staff | Staff (never sees a cost, on any page old or new) |

When both cookies are present the suite session wins; logging in or out here clears it on this app.
This app's own login page stays as the fallback, and picks the name from hr's staff list with
"Other" and free text when the hr link is on.

### Booking link

The Use form's reference becomes a picker of bookings from 3 days back to 7 days ahead (free text is
still allowed, and with the link off it is the plain text box it always was). A use whose reference is
a known booking code stores it in `movements.booking_code`; `/movements?booking=CODE` lists those
uses. When a booking completes, "VW-… finished: record what was used." shows on the home screen
(dashboard for the owner, Use for staff) until a use is posted for it or it is dismissed.

### Shop link

An item is **linked** when it is active, consumable and ticked "Sold in the shop", and a shop variant
has the same SKU. The shop sells whole units, so the tick is refused unless the item's unit is marked
"Whole numbers only" in Settings and nothing fractional is on hand; a ticked item then moves in whole
numbers only. `order.placed` posts one use per line at average cost (purpose "Shop sale", reference the
order code, who "Shop (automatic)"); `order.cancelled` posts an adjustment back ("shop order
cancelled"). Receipts, adjustments and count variances on a linked item send `stock.changed`; movements
caused by shop events send nothing back. The **Reconciliation** page (owner and manager) lists linked
items whose number differs from the shop's once nothing is pending either way, with "Inventory is
right" (sends the difference) and "Shop is right" (posts an adjustment, reason "shop reconciliation").

### Demo data

`npm run suite:demo` empties this app's schema and loads the usual placeholder stock, changed so it
agrees with the neighbours' demos (`lib/suite-demo.ts` is the one file to edit if theirs change):
names on movements are hr's fictional staff; seeded uses refer to the booking system's sample bookings
on their dates; three items carry the SKUs and quantities of three shop variants (`BL-SOP-LAV` 40,
`BL-SOP-UNS` 25, `BL-HNY-250` 38). It queues nothing for any neighbour. It refuses
`NODE_ENV=production` always, and a `DATABASE_URL` unless `ALLOW_REMOTE_RESET=1`.

### Choices made where SPEC-07 and the contract are silent

1. **A sale larger than what is on hand uses what is there** and records the rest as the shortfall
   (rather than using nothing). A line whose SKU is unknown or not ticked posts nothing and is recorded
   as a shortfall for its full quantity. The event is accepted either way.
2. **A cancelled order gives back only what inventory took for it**, and settles that order's
   shortfalls, so a sale that was short does not create stock on cancellation.
3. **"A unit that allows decimals"** did not exist in the data model. Units gained a "Whole numbers
   only" tick (Settings). On a database from before the links, units named pc, pcs, piece, pack, box,
   bottle, roll, set, tank, jar, bar, can, sachet or pair are ticked once, automatically.
4. **A use recorded by hand on a linked item is not sent to the shop** (SPEC-07 lists receipts,
   adjustments and count variances only). It shows on the reconciliation page as a difference.
5. **`booking_code` is stored only when the booking is already known** at the time of the use. The
   ledger is immutable, so a use typed before the booking event arrived keeps its free-text reference
   and is not counted in that booking's costs.
6. **`low_stock_items` for a finished week** is worked out from the ledger as of the end of that
   Sunday, against today's minimums and active flags (those have no history).
7. **A week that has not started** returns `"complete": false` with empty `values`.
8. **`/integration` is closed to the Manager** as well as to Staff (SPEC-07 4.4 says "Owner only").
9. The Reconciliation and Integration links appear in the menu only while the shop link, or any link,
   is switched on.

## Layout

- `lib/db-core.ts` the `Db` interface, transaction helper, schema create/empty;
  `lib/db-postgres.ts` and `lib/db-pglite.ts` the two drivers; `lib/db.ts` the server singleton.
- `lib/stock.ts` the engine; `lib/items.ts`, `lib/movements.ts`, `lib/counts.ts`, `lib/reports.ts`,
  `lib/dashboard.ts`, `lib/settings.ts` rule and read modules; `lib/seed.ts` the placeholder data.
- `components/ui/` shadcn-style components **written by hand** (the shadcn registry was not
  reachable from the build environment, so the CLI could not be used).
- `tests/` the spec's section 8 tests, written before the engine; `tests/suite-*.test.ts` are SPEC-07's.
- `lib/suite/` the shared kit (unchanged copy); `lib/suite-link.ts`, `lib/suite-app.ts` the adapter and the
  suite object; `lib/bookings.ts`, `lib/shop.ts`, `lib/kpi.ts` the three links; `lib/suite-handlers.ts` and
  `lib/suite-endpoints.ts` what is received and answered; `lib/suite-demo.ts` the demo data.

## Deviations from the spec, and why

1. **Postgres instead of `node:sqlite`** (see the top). Consequences: all rule code is async;
   `BEGIN IMMEDIATE` became an advisory lock; the database file `data/inventory.db` became `data/pg/`
   locally; the login lockout counter is a table (`login_attempts`), not memory.
2. **Two extra tables**: `app_meta` (seeded / initialised flags, schema version) and `login_attempts`.
3. **Supplier is optional on a receipt** ("No supplier"), so receiving works before any supplier
   exists, and opening balances have none. The shopping list groups those under "No supplier on record".
4. **Categories and units have no "deactivate"**: the spec's data model gives them no `active` column.
   They can be added, renamed, and deleted only when nothing uses them. Suppliers can be deactivated.
5. **Staff type the unit cost when receiving** and see the totals of what they just typed. The server
   never sends them a cost: not on pages, in action answers, or in CSV routes.
6. **Report windows are Manila calendar days ending today** ("30 days" is today and the 29 before).
   "Unused" means no receipt or use on any of the last 60 calendar days.
7. **Stock value** counts every item that is active or still holds stock, so the report and the
   dashboard always agree.
8. **Inactive items cannot be received or used** (they can still be counted and adjusted).
9. A quantity adjustment is entered as Remove/Add plus a positive quantity rather than a signed number,
   which is harder to get wrong on a phone. The ledger stores the signed quantity.
10. Booking references in the seed (`VW-2611-0004` style) are made-up free text, as the spec says.
11. **SPEC-07 changes** (its section 10): `bookings_ref`, `movements.booking_code`, the "Sold in the shop"
    flag, the purpose "Shop sale", the completed-booking prompt and the reconciliation page were added,
    and "a link to the booking system" is no longer a non-goal. See "Suite links".

## For the owner to decide or supply

- Real `OWNER_PASSWORD`, `STAFF_PASSWORD`, `SESSION_SECRET`, and the Supabase `DATABASE_URL`.
- For the suite: `SUITE_SECRET`, `SUITE_SESSION_SECRET`, the `SUITE_URL_*` addresses and `CRON_SECRET`
  on Vercel; which units are whole-number units; which items are sold in the shop.
- The real item list, minimums and suppliers (after `npm run db:empty`).
