# Balay Lokal storefront

A storefront and order console for a Philippine direct-to-consumer brand, built from `SPEC.md`.
Customers browse, fill a cart, and check out paying by cash on delivery or a GCash reference.
"Balay Lokal" is a placeholder brand and all seed data is fictional.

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
| `ALLOW_REMOTE_RESET` | Must be `1` for `npm run seed` / `db:empty` to run against a `DATABASE_URL`. |

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` / `build` / `start` | Next.js on port 3203 |
| `npm run seed` | Drops every table in the app's own schema, rebuilds them and loads the demo data |
| `npm run db:empty` | The same, but leaves the store empty |
| `npm run test` | Vitest, on an in-memory PGlite database |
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
- `lib/brand.ts` holds the brand; `content/site.ts` holds the site copy; `app/globals.css` holds the colour tokens.
- UI components in `components/ui` are **hand-written in the shadcn/ui style** (class-variance-authority,
  clsx, tailwind-merge): the shadcn CLI could not be reached from the build machine.
- The cart is in `localStorage` (`{ variantId, qty }` only). The server never trusts prices, names or totals from the browser.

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

## For the owner to supply or decide

- The real brand name, tagline, contact details and social links (`lib/brand.ts`), and site copy (`content/site.ts`).
- The real GCash number and account name, shipping fees and free-shipping threshold (`/admin/settings`).
- Real products and photography. Seed photos are Unsplash placeholders.
- `ADMIN_PASSWORD`, `SESSION_SECRET` and `DATABASE_URL` on the host.
