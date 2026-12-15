# Villa Wellsha Shop

The online shop of Villa Wellsha Events and Staycation: a storefront and order console built from
`SPEC.md`, and one of the six systems joined by `SPEC-07-INTEGRATION.md` (short name `shop`).
Customers browse, fill a cart, and check out paying by cash on delivery or a GCash reference.

Only the shop's **name** is real. No contact details, social links, brand story or photographs of the
villa are in the code, because none were supplied: the site shows none rather than invented ones
(`lib/brand.ts`, `content/site.ts`). **All seed data is fictional**; the storefront shows a "Demo data"
notice on every page while the seed catalogue is loaded.

> **Database change from the spec.** The spec says `node:sqlite`. The owner changed this: the app
> will run on Vercel, which keeps no files, so the data lives in **Postgres (Supabase)**. In
> production the app connects with `postgres` (postgres.js) when `DATABASE_URL` is set. With no
> `DATABASE_URL` (local development and the tests) it uses **PGlite**, real Postgres compiled to
> WebAssembly, with its files in `data/pg/`. Everything else follows the spec.

## Run it

Needs Node 22.13 or later.

```bash
npm install
cp .env.example .env.local   # then set ADMIN_PASSWORD and SESSION_SECRET
npm run seed                 # demo catalogue, settings and 15 past orders
npm run dev                  # http://localhost:3203
```

Production: `npm run build && npm run start`. Admin is at `/admin`.

A fresh clone starts with an **empty** store (tables and default settings are created on first
request); the demo data arrives only when you run `npm run seed`.

**Stop the app before `npm run seed` or `npm run db:empty` when using local PGlite**: only one
process may open `data/pg/` at a time.

## Environment variables

| Name | Purpose |
|---|---|
| `ADMIN_PASSWORD` | The single admin password. Login is refused with a clear message if missing. |
| `SESSION_SECRET` | Key for signing the admin cookie (HMAC-SHA256). Same. |
| `DATABASE_URL` | Postgres connection string (Supabase transaction pooler). Unset = local PGlite in `data/pg/`. Never logged. |
| `DB_SCHEMA` | Schema holding this app's tables. Default `shop`. The `public` schema is never touched. |
| `PGLITE_DIR` | Optional: another folder for the local PGlite files. |
| `ALLOW_REMOTE_RESET` | Must be `1` for `npm run seed` / `db:empty` / `suite:demo` to run against a `DATABASE_URL`. |
| `SUITE_SECRET`, `SUITE_SESSION_SECRET`, `SUITE_URL_*`, `SUITE_BYPASS_*`, `CRON_SECRET` | The links to the other systems. All optional; see "Suite links" below. |

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js on port 3203 |
| `npm run seed` | Drops every table in the app's own schema, rebuilds them and loads the demo data |
| `npm run db:empty` | The same, but leaves the store empty |
| `npm run suite:demo` | The demo seed plus three variants linked to the inventory app's demo items (see "Suite links"). Refuses `NODE_ENV=production` always |
| `npm run test` | Vitest, on an in-memory PGlite database: the shop's own tests, its suite tests (`tests/suite-*.test.ts`) and the shared kit's (`lib/suite/tests/`) |
| `npm run lint` | ESLint |
| `npm run check:images` | Fetches every seeded image URL and fails unless each is HTTP 200 with an image type |

## How it is put together

- `lib/orders.ts`, `lib/shipping.ts`: the rules of spec section 4, testable without the UI.
  Placing an order is one transaction: `pg_advisory_xact_lock` first (writers take turns, the
  Postgres replacement for `BEGIN IMMEDIATE`), then `update variants set stock = stock - $1 where
  id = $2 and stock >= $1` per line, then prices from the database, then the order and snapshots.
- `lib/db-core.ts` is the small database interface; `lib/db-postgres.ts` and `lib/db-pglite.ts`
  implement it. The schema is created only when `pg_namespace` shows it is missing (never
  `create schema if not exists`), and reset scripts drop tables and functions inside it, never the schema.
- The login lockout (5 failures, 15 minutes) is a table, not memory, because a serverless host runs several copies.
- `lib/brand.ts` holds the brand (name only; contact and social are empty until supplied); `content/site.ts` holds the site copy; `app/globals.css` holds the colour tokens.
- UI components in `components/ui` are **hand-written in the shadcn/ui style** (class-variance-authority,
  clsx, tailwind-merge): the shadcn CLI could not be reached from the build machine.
- The cart is in `localStorage` (`{ variantId, qty }` only). The server never trusts prices, names or totals from the browser.

## Suite links (SPEC-07)

The shop is one of six Villa Wellsha systems. It keeps its own database and never reads another
app's; everything between apps is signed HTTPS JSON under `/api/suite/`. The shared code is in
`lib/suite/`, **copied unchanged** from `/home/user/apps/suite-kit` (fix bugs there and copy again).
The shop's own side is `lib/suite-core.ts`, `lib/suite-app.ts`, `lib/suite-links.ts`,
`lib/suite-kpi.ts`, `lib/suite-routes.ts`, `lib/roles.ts`.

**Every link is optional.** With every `SUITE_URL_*` unset the shop behaves exactly as `SPEC.md`
describes and makes no outbound request (`tests/suite-alone.test.ts`). No storefront page ever asks a
neighbour anything: the customer never waits on, or fails because of, another system.

### Variables

| Name | Purpose |
|---|---|
| `SUITE_SECRET` | Signs requests between apps. Same value in every app, at least 32 random characters. Unset (or too short in production) = every suite request gets 401 and nothing is sent; queued events wait |
| `SUITE_SESSION_SECRET` | Signs the suite login cookie and the launcher's enter tokens. Must differ from `SUITE_SECRET` |
| `SUITE_URL_STOCK` | Inventory. Unset = no variant is treated as linked, nothing is queued |
| `SUITE_URL_KPI` | The launcher and dashboard. Unset = no launcher link; the shop's own password login keeps working |
| `SUITE_URL_SHOP`, `_BOOK`, `_HR`, `_SITE` | Only used by the status page's health check and "Send test" |
| `SUITE_BYPASS_<APP>` | Optional secret, sent as `x-vercel-protection-bypass` to that app |
| `CRON_SECRET` | Lets Vercel Cron call `/api/suite/cron` |

All server-side only; none is ever logged or sent to the browser.

### Cron

`vercel.json` declares one daily run: `GET /api/suite/cron` at `15 18 * * *` UTC. It delivers queued
events and refreshes the list of linked variants. Between crons, queued events are also sent right
after the request that queued them (`after()`), after any signed request the shop receives, and when
the Owner opens `/admin/integration`.

### Signing in (section 5)

The admin accepts **either** the shop's own password (`ADMIN_PASSWORD`, counts as Owner) **or** the
suite session set by `GET /api/suite/enter?t=<token>` from the launcher. Checked in middleware, in
every admin page and in every server action (`lib/action.ts`, `lib/auth.ts`, table in `lib/roles.ts`):

| Role | Shop admin |
|---|---|
| Owner | everything |
| Manager | the order screens and their actions only; any other admin page sends them to Orders |
| Staff | no access: back to the launcher (`?notice=no-access`), or to the shop's login when there is no launcher |

### Inventory (section 6.3)

- A variant is **linked** when its SKU equals the SKU of an item returned by inventory's
  `GET /api/suite/items?sellable=1`. The shop reads that list (signed, 3-second timeout, last good
  answer remembered in `suite_cache`) when the Owner opens a product or the status page, after a
  product is saved, and in the daily cron. The result is stored on the variant (`variants.linked`,
  `variants.stock_url`), not in memory. If two variants carry the same SKU only one is linked (an
  active one first, then the oldest). A variant with an empty SKU is never linked.
- **The shop stays the gatekeeper.** The order transaction is unchanged and can never oversell. It
  additionally queues one `order.placed` event for `stock` with only the linked lines, in the same
  transaction. Cancelling an order queues one `order.cancelled` with the lines that were reported
  when it was placed (`order_items.suite_sku`), once.
- `stock.changed` from inventory adds the signed difference to the variant with that SKU, never below
  zero. A SKU the shop does not have, or a difference that is not a whole number, is answered 422.
  The same event delivered twice changes stock once (the inbox).
- In the product form the stock of a linked variant is read-only with a link to the item in
  inventory, and the server ignores any stock change sent for it. Changing its SKU unlinks it.
- **No customer detail ever leaves the shop**: no event or response carries a name, mobile, address,
  delivery note or payment reference (`tests/suite-shop.test.ts`, "privacy").

### What the shop exposes and consumes

All under `/api/suite/`, signed per SPEC-07 4.1, `Cache-Control: no-store`.
Errors: `401 {"error":"unauthorized"}`, `400 {"error":"bad_request"}`, `422 {"error":"rejected","reason":"…"}`.

| Endpoint | Caller | Answer |
|---|---|---|
| `GET health` | any suite app | `{"app":"shop","version":"0.1.0","time":"2026-12-15T13:05:00+08:00"}` |
| `POST events` | `stock` (`suite.test` from any) | `{"ok":true,"duplicate":false}`; accepts `stock.changed` with payload `{"sku":"SOAP-01","delta":12,"reason":"receipt"}` |
| `GET variants?linked=1` | `stock` | `{"variants":[{"sku":"SOAP-01","stock":24,"pending_events":0}]}` |
| `GET kpi?week=YYYY-MM-DD` | `kpi` | `{"week":"2026-12-07","complete":true,"values":{"shop_revenue":2070,"shop_orders":3}}`; not a Monday → 400 |
| `GET summary` | `kpi` | `{"line":"4 orders to pack"}`, or `{"line":""}` |
| `GET enter?t=<token>` | a browser, from the launcher | sets the suite session cookie, redirects to `/admin` (Owner) or `/admin/orders` (Manager) |
| `GET cron` | Vercel Cron (`Authorization: Bearer $CRON_SECRET`) or a signed request | `{"ok":true,"sent":0,"deferred":0,"failed":0,"job":"none"}` |

Sent to `stock`: `order.placed` and `order.cancelled`, both with payload
`{"code":"BL-2612-0007","lines":[{"sku":"SOAP-01","quantity":2}]}`. Read from `stock`:
`GET /api/suite/items?sellable=1` (only `sku` and `url` of each item are used).

Choices made where the contract is silent:

- `variants` always returns the linked variants only, with or without `?linked=1`, ordered by SKU.
- `pending_events` is counted **per variant**: the shop's not-yet-delivered events to inventory whose
  lines mention that SKU. Failed events are not counted (they are on the status page, in red).
- `shop_revenue` is the sum of `subtotal` (goods only, no shipping fee) of orders **placed** in the
  week (Monday 00:00 to next Monday 00:00, Manila) and not cancelled, whenever the cancellation
  happened. A week with no orders is a real `0`; `complete` is false until the week has ended.
- The summary line counts orders that are new or confirmed (placed and not yet shipped).
- A `stock.changed` for a SKU the shop has but has not yet marked as linked is applied and marks the
  variant linked: inventory only reports items it sells through the shop.

### When a neighbour is down

- **Inventory down:** orders and cancellations go through as usual; their events wait in
  `suite_outbox` and are retried after 1, 5, 15 and 60 minutes, then every 6 hours, in order. After 7
  days (or at once on a 422) an event is marked failed: a red banner appears on every admin page and
  `/admin/integration` (Owner only) shows what failed, why, and a **Retry now** button. The product
  form keeps the last known links and says "inventory did not answer; as of 10:42 AM".
- **Launcher down:** sign in at `/admin/login` with the shop's own password.
- **The shop down:** inventory queues its `stock.changed` events and the shop applies each once when
  it is back.

### Demo data

`npm run suite:demo` loads the ordinary demo seed and adds one made-up product, "Stockroom Items
(demo)", whose three variants carry the SKUs and end quantities of three items in the inventory app's
own seed: `AMN-0006` Cotton Buds Pack (60), `CLN-0006` Scrub Sponge (36), `KIT-0006` Tea Bags (10).
When inventory's demo flags the same three items as sold in the shop, its reconciliation page starts
clean. Local PGlite by default; refuses a `DATABASE_URL` unless `ALLOW_REMOTE_RESET=1`, and refuses
`NODE_ENV=production` always.

## Philippine address list

`content/ph/provinces.json` (83 entries: 82 provinces plus Metro Manila) and one file of cities and
municipalities per province in `content/ph/cities/`. Only the province list ships with the checkout
page; cities are fetched from `/api/cities/<province>` when a province is chosen.

Source: the PSGC tables (2nd quarter 2025) shipped in the npm package **`@jobuntux/psgc` version 0.2.1**,
converted once with `scripts/convert-psgc.mjs`. The package is not a dependency. Choices made in the conversion:

- Metro Manila is one entry with its 16 cities and Pateros; Manila's districts are folded into "Manila".
- Highly urbanised cities are filed under the province they sit in (Cebu City under Cebu, Davao City under Davao del Sur, and so on).
- "City of X" is written "X City".
- The City of Isabela is filed under Basilan, and the eight Special Geographic Area municipalities of BARMM under Cotabato.

The province to region group map (Metro Manila, Luzon, Visayas-Mindanao) is kept by hand in `lib/shipping.ts`;
a test checks that every province has a group.

## Deviations from the spec, and why

1. **Postgres instead of `node:sqlite`** (owner's decision, above). `BEGIN IMMEDIATE` became an advisory
   lock at the start of every write transaction. The database file `data/store.db` became the folder `data/pg/`.
2. **Homepage hero flag** is a settings key (`hero_product_id`), set with a checkbox on the product screen,
   because the spec's `products` table has no hero column. With none chosen, the first featured product is used.
3. **Extra tables**: `login_attempts` (lockout) and `app_meta` (one row), required by the move to Postgres.
4. **Delete** hides a product that appears in any order (sets it not active), as the spec says; a product
   that was never ordered is really deleted, so test entries do not pile up. Same for removed variants.
5. **Stock edits in the admin are applied as a change**, not an absolute number, so saving a product form
   cannot undo an order that came in while the form was open.
6. **Images** are drawn with the same optimiser URLs and `srcset` as `next/image` (through its
   `getImageProps`), as plain `<img>` tags, to keep JavaScript off the storefront. Addresses outside
   `images.unsplash.com` are shown unoptimised rather than crashing the page.
7. **An admin action sent after the session ended** is refused by middleware and the page says so,
   with a "Log in again" link, rather than redirecting mid-action.
8. Mobile numbers are stored in one form (`09XXXXXXXXX`) whichever format was typed.

9. **SPEC-07 on Vercel and Supabase** (`/home/user/apps/SUITE-NOTES.md`): no in-process timer (events are
   sent after the response, on the daily cron and whenever a signed request arrives), no shared cookie
   (the launcher hands over with a one-use token and the shop sets its own suite cookie), no `DEPLOY.md`.
10. **The status page is `/admin/integration`**, not `/integration`: every staff page of the shop lives under `/admin`.
11. **The brand story band, the photo gallery and the contact and social blocks are hidden** (spec 6.1 and the
    shared footer list them) until the owner supplies real content: the shop now carries the villa's name,
    and invented text or stock photographs would read as facts about the villa. Three FAQ entries that
    promised delivery times, cancellation and refund terms were removed for the same reason.
12. **Order codes keep the `BL-` prefix**: it is in the suite contract's example and in existing orders.

## For the owner to supply or decide

- Real contact details and social links (`lib/brand.ts`); a brand story, photographs and any delivery, cancellation
  or refund terms to publish (`content/site.ts`).
- **The real GCash number and account name** (`/admin/settings`). The built-in defaults (`0917 000 0000`,
  "Balay Lokal") are placeholders from the original spec and are shown to customers at checkout until changed.
- Shipping fees and the free-shipping threshold (`/admin/settings`).
- The suite variables above on the host (`SUITE_SECRET`, `SUITE_SESSION_SECRET`, `SUITE_URL_*`, `CRON_SECRET`).
- Real products and photography. Seed photos are Unsplash placeholders.
- `ADMIN_PASSWORD`, `SESSION_SECRET` and `DATABASE_URL` on the host.
