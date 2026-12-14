# SPEC-03 — E-commerce storefront for a Philippine direct-to-consumer brand (MVP)

A fast, beautiful storefront plus a simple order console. Checkout collects orders paid by cash on delivery or GCash reference. There is no card gateway in this version.

**How to use this file:** put it in an empty repo, read it fully, then build in the order given in section 11. Section 2 lists the assumptions already made for you; build on them without asking. Ask the owner only when something here contradicts itself or cannot be built as written.

---

## 1. Stack (do not deviate)

- Next.js 15 App Router, TypeScript (strict), Tailwind CSS, shadcn/ui.
- Database: `node:sqlite` (built into Node, no native add-on). Requires Node 22.13 or later; put that in `engines` and `.nvmrc`.
- One singleton connection in `lib/db.ts`. Database file at `data/store.db` (git-ignored). `PRAGMA journal_mode = WAL` and `PRAGMA foreign_keys = ON` on open.
- No Docker, no cloud services, no payment SDK, no email provider, no ORM.
- All database access happens on the server (server components, server actions, route handlers). Never import `lib/db.ts` from a client component.
- Cart lives in `localStorage` on the client and is sent to the server at checkout.
- Validation with zod on every server action input.
- Tests with Vitest, using an in-memory database (`:memory:`).
- Currency is Philippine peso stored as whole-peso integers and shown as `₱1,500`. Timezone is `Asia/Manila` everywhere.

### Environment variables

| Name | Purpose |
|---|---|
| `ADMIN_PASSWORD` | The single admin password |
| `SESSION_SECRET` | Key for signing the admin cookie (HMAC-SHA256) |

Provide `.env.example`. Admin login must fail with a clear error if either is missing.

### Scripts

`npm run dev`, `npm run build`, `npm run start`, `npm run seed` (wipes and reseeds), `npm run test`, `npm run lint`.

---

## 2. Assumptions already decided

These fill gaps in the original brief. Build on them; they are listed so the owner can change them later.

1. **Brand is a placeholder.** Brand name, tagline, order-code prefix and social links live in one file, `lib/brand.ts`. Seed with the placeholder brand "Balay Lokal" (prefix `BL`), a small-batch pantry and wellness brand, until the owner supplies the real one.
2. **Price is per product.** Variants (size, flavour) share the product's price and differ only in stock and SKU. Every product has at least one variant; a product with no real options gets a single variant called "Standard".
3. **GCash reference is required at checkout.** The customer sees the total and the GCash number, sends the payment, then types the reference before placing the order. Cash on delivery shows no reference field.
4. **Stock is taken when the order is placed,** for both payment methods, and returned on cancel.
5. **An order can be cancelled while it is new, confirmed or shipped,** not after it is delivered.
6. **Revenue figures exclude cancelled orders.**
7. **Low stock means 5 or fewer,** adjustable in settings.
8. **Site copy** (brand story, FAQs, gallery, shipping text) lives in `content/site.ts` and is not editable from the admin in this version.

---

## 3. Data model

Timestamps are ISO 8601 UTC `TEXT`. Money is `INTEGER` whole pesos.

```
products     id, slug UNIQUE, name, category, description,
             details, how_to_use,            -- text for the product tabs
             price, compare_at NULL, images JSON (array of URL strings),
             featured, active, sort_order, created_at

variants     id, product_id FK, name, sku, stock (CHECK stock >= 0), active

orders       id, code UNIQUE ("BL-YYMM-####"), customer_name, mobile,
             province, city, address, notes,
             region_group ('ncr'|'luzon'|'vismin'),
             payment_method ('cod'|'gcash'), gcash_ref NULL,
             subtotal, shipping_fee, total,
             status ('new'|'confirmed'|'shipped'|'delivered'|'cancelled'),
             admin_notes NULL, restocked_at NULL,
             idempotency_key UNIQUE, created_at, updated_at

order_items  id, order_id FK, product_id FK, variant_id FK,
             name_snapshot, variant_snapshot, price_snapshot, qty

settings     key PRIMARY KEY, value
             -- free_shipping_threshold, gcash_number, gcash_name,
             -- shipping_fee_ncr, shipping_fee_luzon, shipping_fee_vismin,
             -- low_stock_threshold
```

Indexes: `products(category, active)`, `variants(product_id)`, `orders(status, created_at)`, `order_items(order_id)`.

**Order code:** brand prefix + `-` + two-digit year + two-digit month of creation (Manila time) + `-` + a four-digit sequence that restarts each month, for example `BL-2612-0001`. Generate inside the order transaction.

**Products and variants are never hard-deleted once they appear in an order.** "Delete" in the admin sets `active = 0`.

---

## 4. Core rules

Put these in `lib/orders.ts` and `lib/shipping.ts` as functions that can be tested without the UI.

### 4.1 Placing an order

The browser sends only variant IDs and quantities, plus the customer details. **The server never trusts prices, names or totals from the browser.** In one `BEGIN IMMEDIATE` transaction:

1. Load each variant and its product. Reject if any is inactive or missing.
2. For each line run `UPDATE variants SET stock = stock - :qty WHERE id = :id AND stock >= :qty`. If any update changes zero rows, roll back the whole order and return which item is short and how many are left.
3. Compute subtotal from current database prices, then shipping and total (4.3).
4. Insert the order and its items with name, variant name and price snapshots.

Stock can never go below zero, and two customers buying the last unit at the same moment results in exactly one order.

The checkout form carries a random idempotency key generated when the page loads. A second submit with the same key returns the existing order instead of creating another.

### 4.2 Snapshots

Order items store the product name, variant name and price at the time of purchase. Later edits to a product never change past orders. Order screens read only from the snapshots.

### 4.3 Shipping and totals

- The province chosen at checkout maps to a region group: NCR, Luzon, or Visayas-Mindanao. Store the group on the order.
- `shipping_fee` = 0 when `subtotal >= free_shipping_threshold`, otherwise the fee for that region group.
- `total = subtotal + shipping_fee`.
- With the default threshold of ₱1,500: a subtotal of ₱1,499 pays shipping, ₱1,500 exactly ships free.
- Worked example (NCR fee ₱100): 3 × ₱450 = ₱1,350 subtotal, ₱100 shipping, **₱1,450 total**. 2 × ₱750 = ₱1,500 subtotal, free shipping, **₱1,500 total**.

### 4.4 Status flow

| From | Action | To |
|---|---|---|
| new | confirm | confirmed |
| confirmed | mark shipped | shipped |
| shipped | mark delivered | delivered |
| new, confirmed, shipped | cancel | cancelled |

Any other change is rejected on the server. `delivered` and `cancelled` are final.

### 4.5 Cancelling

Cancelling adds each item's quantity back to its variant and sets `restocked_at`, in one transaction. If `restocked_at` is already set, do not restock again.

### 4.6 Out of stock

- A variant with zero stock is shown but cannot be selected. A product whose variants are all at zero shows "Sold out" on its card and page.
- Quantity pickers cannot exceed the variant's stock.

### 4.7 Checkout validation (server side)

- Name required. Mobile is a Philippine mobile number (`09XXXXXXXXX` or `+639XXXXXXXXX`).
- Province and city must be a valid pair from the bundled list. Street address required.
- Payment method is `cod` or `gcash`. `gcash_ref` is required for GCash (8 to 20 letters or digits) and must be empty for cash on delivery.
- Cart has at least one line; each quantity is a whole number from 1 to 20.
- Hidden honeypot field; silently drop submissions that fill it.

---

## 5. Public storefront

Shared: header with logo, Shop link, search and a cart button showing the item count; footer with FAQs, contact and social links.

1. **`/`** — hero built around **one** hero product and one promise, with a single clear button; best-sellers row (featured products); category tiles; brand story band; Instagram-style gallery; footer with FAQs.
2. **`/shop`** — product grid; category filter; sort by featured, price low to high, price high to low; search by name. Filter, sort and search are kept in the URL.
3. **`/product/[slug]`** — image gallery; price with the compare-at price struck through when set; variant picker; quantity; add to cart; tabs for Details, How to use and Shipping; three related products from the same category.
4. **Cart drawer** — opens on add to cart and from the header. Line items with quantity steppers and remove; free-shipping progress bar ("₱350 away from free shipping", then "You've unlocked free shipping"); subtotal; checkout button. Shipping is shown as "calculated at checkout".
5. **`/checkout`** — one page:
   - Contact: name, mobile.
   - Address: province dropdown, then city dropdown filtered by province, street address, delivery notes.
   - Payment: cash on delivery or GCash. Choosing GCash reveals the GCash number and account name, the exact amount to send, and the reference field.
   - Order summary that updates the shipping fee as soon as a province is chosen.
   - Place order, then redirect to the thank-you page and clear the cart.
6. **`/thank-you/[code]`** — order code, items, totals, payment method and what happens next ("We'll text you to confirm within 24 hours"). Because order codes are easy to guess, this page **must not show** the customer's name, mobile number or address. Not indexed by search engines.

### Cart behaviour

- Stored in `localStorage` as a list of `{ variantId, qty }`. Read it only after the page has loaded in the browser, so the server and browser render the same thing first.
- When the cart drawer or checkout opens, ask the server for current name, price, image and stock for those variants. Drop lines that are no longer sold, reduce quantities that exceed stock, and tell the customer what changed.
- If the server rejects an order for stock (4.1), keep the customer on checkout with the cart corrected and a clear message.

### Philippine address list

- Bundle a static list of provinces and their cities and municipalities in the repo, based on the official PSGC list. Metro Manila appears as one entry in the province dropdown.
- Load cities for a province only when it is chosen, so the full list is not shipped with every page.
- Keep a separate map of province to region group in `lib/shipping.ts`.

---

## 6. Admin console (`/admin`)

### Auth

- `/admin/login` takes the password and compares it to `ADMIN_PASSWORD` with a timing-safe comparison.
- On success set a cookie holding an expiry and an HMAC-SHA256 signature made with `SESSION_SECRET`: `HttpOnly`, `SameSite=Lax`, `Secure` in production, 7-day lifetime.
- `middleware.ts` protects every `/admin` route except the login page. Every admin server action also verifies the cookie itself.
- Five failed attempts from one IP locks login for 15 minutes (in-memory counter is fine). Include a logout button.

### Pages

7. **`/admin`** — today's orders (Manila day), today's revenue, count of orders still `new`, and low-stock variants with their product name and remaining stock.
8. **`/admin/orders`** — table with code, date, customer, city, payment method, total and status; filter by status; search by code, name or mobile; newest first. A row opens the detail: items, address, payment method and GCash reference, totals, the status buttons allowed by section 4.4, and internal notes that save without changing status. Cancel asks for confirmation and says stock will be returned.
9. **`/admin/products`** — list, create and edit: name, slug (auto-filled from name, editable, unique), category, description, details, how to use, price, compare-at price, images as URL strings (add, remove, reorder), featured, active. Variants are edited on the same screen: name, SKU, stock, active.
10. **`/admin/settings`** — free-shipping threshold, GCash number and account name, shipping fee for NCR, Luzon and Visayas-Mindanao, low-stock threshold.

---

## 7. Seed data

`npm run seed` must produce a store that looks real on first run.

- **12 products in 3 categories,** with believable names, descriptions and tab copy. Mix of prices, some with a compare-at price, 4 featured, one flagged as the homepage hero.
- **Variants with stock:** most products have 2 or 3 variants; include a couple of low-stock variants, one sold-out variant, and one fully sold-out product.
- **15 past orders** spread over the last 30 days in every status, both payment methods, all three region groups, some above and some below the free-shipping threshold. Totals must follow the rules in section 4.3.
- **Settings:** threshold ₱1,500; shipping ₱100 NCR, ₱150 Luzon, ₱200 Visayas-Mindanao; GCash `0917 000 0000`; low stock 5. These are placeholders.
- **Images:** Unsplash image URLs. Allow `images.unsplash.com` in the Next.js image settings. Check that every seeded URL actually loads, and show a neutral placeholder if an image ever fails.

---

## 8. Tests (write these before the code they test)

In `tests/`, running against an in-memory database:

1. Placing an order reduces each variant's stock by the quantity bought.
2. An order for more than the available stock is rejected and changes nothing, including the other lines in the same order.
3. Two orders for the last unit: the first succeeds, the second is rejected.
4. Shipping: ₱1,499 pays the region fee; ₱1,500 is free; each region group returns its own fee.
5. Totals are computed from database prices even when the request claims different prices.
6. Snapshots: changing a product's name and price after an order leaves the order unchanged.
7. Cancelling returns stock once; cancelling again or cancelling a delivered order is rejected and does not restock.
8. Status flow: every row of the table in section 4.4 is allowed, and a sample of others are rejected.
9. GCash orders require a reference; cash on delivery orders store none.
10. The same idempotency key submitted twice creates one order.
11. Order code format and monthly sequence.

---

## 9. Design and performance

- **Premium, not a template.** Give the brand a point of view: a distinctive pairing of heading and body fonts (loaded with `next/font`), a restrained palette with one confident accent defined as CSS variables and shadcn theme tokens, generous spacing, and product photography as the star.
- **Mobile first.** Most customers will arrive from social media on a phone. Design at 375px wide first, then scale up. The whole purchase can be done with one thumb: large tap targets, add-to-cart and place-order buttons pinned to the bottom of the screen, the right keyboard for the mobile number field, and address fields that work with autofill.
- **Performance:** the homepage must score 90 or higher on Lighthouse mobile performance, measured against a production build. Use `next/image` with correct sizes, give the hero image priority, lazy-load everything below it, render the storefront on the server, and keep client-side code to the cart, variant picker and checkout form.
- **Empty states are designed.** With an empty database, the homepage, shop, cart and every admin page show a helpful message and a next step, never an error.
- **Motion** is subtle: the cart drawer slides, the progress bar fills, cards respond to touch. Respect `prefers-reduced-motion`.
- **Admin** is plain, dense and fast. Clarity over style.
- Accessible by default: visible focus, labelled fields, readable contrast, the cart drawer and menus usable by keyboard.

---

## 10. Non-goals for this version

Card payments, customer accounts, vouchers and promo codes, per-variant pricing, inventory sync with other channels, courier integrations, emails or SMS, product reviews, multiple admin users.

---

## 11. Build order

1. Project setup, database schema and seed.
2. Order, stock and shipping logic. **Write the tests in section 8 first.**
3. Storefront pages: home, shop, product.
4. Cart drawer, checkout and thank-you page.
5. Admin auth, dashboard and orders.
6. Products management.
7. Settings.
8. Design pass: premium, not template-like.
9. Lighthouse pass on the homepage.

Commit after each step. Run the tests and a production build before moving on.

---

## 12. Acceptance checklist

- [ ] Add to cart, check out, and the order appears in `/admin/orders` as "new" with correct totals.
- [ ] Stock goes down when an order is placed and comes back when it is cancelled.
- [ ] Free shipping applies at exactly ₱1,500 and not at ₱1,499.
- [ ] A GCash order stores the reference; cash on delivery does not ask for one.
- [ ] Editing a product's price in the admin does not change any past order.
- [ ] A sold-out variant cannot be selected or ordered.
- [ ] Every `/admin` page and action is unreachable without logging in.
- [ ] On a phone at 375px wide, the whole purchase works one-handed.
- [ ] An empty database shows designed empty states, not a crash.
- [ ] The homepage scores 90 or higher on Lighthouse mobile performance.
- [ ] `npm run seed && npm run test && npm run build` passes from a clean checkout.

---

## Kickoff prompt

> Read SPEC.md and build it. Follow the build order in section 11 and write the tests in section 8 before the order logic. Use the assumptions in section 2 without asking. Ask me only when the spec contradicts itself or cannot be built as written. After each build step, run the tests and tell me in two or three lines what now works.
