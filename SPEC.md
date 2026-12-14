# SPEC-05 — Supplies and inventory system for Villa Wellsha Events and Staycation (MVP)

Stock you can trust for a private events and staycation villa: supplies in, supplies used, live quantities, a shopping list when things run low, and a physical-count workflow. It covers what gets used up (toiletries, cleaning supplies, pool chemicals, coffee) and what the villa owns and must not lose (linens, chairs, tables, glassware).

**How to use this file:** put it in an empty repo, read it fully, then build in the order given in section 11. Section 2 lists the assumptions already made for you; build on them without asking. Ask the owner only when something here contradicts itself or cannot be built as written.

---

## 1. Stack (do not deviate)

- Next.js 15 App Router, TypeScript (strict), Tailwind CSS, shadcn/ui.
- Database: `node:sqlite` (built into Node, no native add-on). Requires Node 22.13 or later; put that in `engines` and `.nvmrc`.
- One singleton connection in `lib/db.ts`. Database file at `data/inventory.db` (git-ignored). `PRAGMA journal_mode = WAL` and `PRAGMA foreign_keys = ON` on open.
- No Docker, no cloud services, no ORM, no chart library (the one small chart is plain SVG).
- **Seed on first boot:** when the database file does not exist, create the schema and load the seed data automatically.
- All database access happens on the server (server components, server actions, route handlers). Never import `lib/db.ts` from a client component.
- Validation with zod on every server action input.
- Tests with Vitest, using an in-memory database (`:memory:`).
- Currency is Philippine peso. Dates and "today" use `Asia/Manila`.

### Environment variables

| Name | Purpose |
|---|---|
| `OWNER_PASSWORD` | Owner: everything |
| `STAFF_PASSWORD` | Staff: receive, use and count only |
| `SESSION_SECRET` | Key for signing the session cookie (HMAC-SHA256) |

Provide `.env.example`. If `STAFF_PASSWORD` is unset, staff login is unavailable. Refuse login entirely if the two passwords are identical. For local development only, fall back to `owner` / `staff` and a fixed secret with a visible warning banner; in production, refuse to log anyone in until `OWNER_PASSWORD` and `SESSION_SECRET` are set.

### Scripts

`npm run dev`, `npm run build`, `npm run start`, `npm run test`, `npm run lint`, `npm run db:reset` (delete and reseed), `npm run db:empty` (schema only).

---

## 2. Assumptions already decided

These fill gaps. Build on them; they are listed so the owner can change them later.

1. **The business name is "Villa Wellsha Events and Staycation"** and lives in one file, `lib/brand.ts`. Nothing else about the villa is stated anywhere in the app.
2. **Two kinds of item.**
   - **Consumable** — used up: shampoo sachets, tissue, dishwashing liquid, chlorine, coffee, LPG. Staff record each use.
   - **Reusable** — owned and kept: towels, bed sheets, tablecloths, chairs, tables, glassware. These are never "used". Their quantity changes only by buying more, by a count, or by an owner adjustment (damaged, lost, retired).
3. **Every use names where it went.** A use has a required purpose from a fixed list: Guest rooms, Function hall or event, Pool, Kitchen and coffee, Cleaning, Other (with text). A booking code may be typed as an optional reference; it is free text and is not checked against any booking system.
4. **Quantities can have up to 3 decimals** (kilos of chlorine, litres of detergent). They are stored as whole thousandths so that sums are always exact.
5. **Login asks for a name as well as the password.** Passwords are shared, so the name is what makes "who" in the ledger useful.
6. **Each posting gets its own document number** (`RCV-2612-0001`, `USE-…`, `ADJ-…`, `CNT-…`), separate from the supplier's receipt number, which is optional.
7. **The owner can post manual adjustments** with a required reason. This is how mistakes are corrected, since movements cannot be edited.
8. **The owner can correct an item's average cost** with a cost-correction entry in the ledger, for the case where a receipt was typed with the wrong price.
9. **Adjustments never change average cost,** only quantity. Only receipts and cost corrections do.
10. **No movement may take stock below zero.**
11. **Movements are dated when they are posted.** Back-dating is not in this version.
12. **Staff can look at items and the ledger read-only, without cost or value figures.** They cannot open the dashboard, reports, settings or item editing.
13. **Only one count session can be open at a time.** Items left blank in a count are treated as not counted.
14. **"Minimum on hand" is the alarm level for both kinds:** the reorder point for a consumable, the number the villa needs to operate for a reusable (for example 60 chairs).
15. **Unused stock applies to consumables only** and ignores adjustments: a consumable is unused when it has stock and no receipt or use in 60 days.
16. **New items can be given an opening quantity and cost,** which is posted as a receipt with the reference "OPENING".
17. **The dashboard chart shows peso value in and out,** not quantities, because adding pieces to kilos is meaningless.
18. **The seeded item list is a typical placeholder,** not the villa's real stock. The owner replaces it after `npm run db:empty`.

---

## 3. Data model

Timestamps are ISO 8601 UTC `TEXT`. **Quantities are `INTEGER` thousandths** (2.5 kg is stored as 2500); convert only at the edges with helpers in `lib/qty.ts`. Costs are `REAL` pesos rounded to 4 decimals; money shown to users is rounded to 2.

```
items           id, sku UNIQUE, name, category_id FK, unit_id FK,
                kind ('consumable'|'reusable'),
                qty (thousandths, CHECK qty >= 0), avg_cost,
                min_on_hand (thousandths), storage_note NULL,
                active, created_at

categories      id, name UNIQUE
units           id, name UNIQUE            -- pc, pack, box, bottle, roll, kg, L, gal, tank, set
suppliers       id, name UNIQUE, contact, active

movements       id, item_id FK,
                type ('receive'|'use'|'adjust'),
                qty_delta (thousandths, signed),
                unit_cost NULL,
                doc_no, ref_no NULL, supplier_id NULL FK,
                purpose NULL,              -- for 'use': guest_rooms|event|pool|kitchen|cleaning|other
                purpose_text NULL,
                reason NULL, note NULL,
                actor ('owner'|'staff'), actor_name,
                created_at

count_sessions  id, doc_no, scope ('all'|'category'), category_id NULL FK,
                status ('open'|'posted'|'discarded'),
                started_at, started_by, posted_at NULL, posted_by NULL

count_lines     id, session_id FK, item_id FK, expected, actual NULL, variance NULL,
                UNIQUE(session_id, item_id)

doc_counters    prefix, period, last_no, PRIMARY KEY(prefix, period)
posted_keys     form_key PRIMARY KEY, doc_no, created_at
```

Indexes: `movements(item_id, id)`, `movements(created_at)`, `movements(type, created_at)`, `movements(doc_no)`, `items(category_id)`.

What `unit_cost` holds on a movement:

| Movement | `unit_cost` |
|---|---|
| receive | the cost typed on the receipt |
| use | the item's average cost at the moment of posting |
| adjust (quantity) | the item's average cost at the moment of posting |
| adjust (cost correction, `qty_delta = 0`) | the new average cost |

**Movements are immutable.** Add database triggers that raise an error on any `UPDATE` or `DELETE` of the `movements` table. There is no edit or delete anywhere in the UI. Items, categories, units and suppliers that are referenced by anything cannot be deleted, only deactivated.

---

## 4. Core rules — why the stock can be trusted

All stock changes go through one module, `lib/stock.ts`. Nothing else writes to `movements`, `items.qty` or `items.avg_cost`.

### 4.1 Posting

Every posting (a receipt, a use, an adjustment, a count) runs in a single `BEGIN IMMEDIATE` transaction that:

1. Re-reads each item's current quantity and average cost.
2. Validates every line against the rules below.
3. Inserts the movement rows and updates `items.qty` (and `avg_cost` where the rule says so).
4. Commits all lines or none.

Each form carries a random key generated when the page loads; a second submit with the same key returns the first result instead of posting twice.

### 4.2 Receiving

- Quantity must be greater than 0; unit cost must be 0 or more.
- `new_avg = (old_qty × old_avg + rcv_qty × rcv_cost) ÷ (old_qty + rcv_qty)`, rounded to 4 decimals.
- When old quantity is 0, the new average is simply the receipt cost.
- Example: receive 10 at ₱50, then 10 at ₱100. Quantity is 20, average cost is **₱75.00**.
- If an item appears on two lines of one receipt, apply them in order.

### 4.3 Using

- Only consumable items can be used. A use line for a reusable item is rejected: "Bath Towel is a reusable item. Record damage or loss as an adjustment."
- Quantity must be greater than 0. A purpose is required; "Other" requires text.
- **Hard block:** if the total requested for an item across all lines exceeds the quantity on hand, nothing is posted. The error names the item and the numbers: "Cannot use 25 pc of Shampoo Sachet — only 20 pc on hand."
- Uses reduce quantity and never change average cost.

### 4.4 Adjusting (owner only, except through a count)

- **Quantity adjustment:** a signed quantity and a required reason (damaged, lost, retired, found, entry correction, other with text). The resulting quantity cannot be negative. Average cost is unchanged.
- **Cost correction:** sets a new average cost with `qty_delta = 0` and a required reason.

### 4.5 Cached quantity must equal the ledger

- `items.qty` is a cache of the sum of that item's `qty_delta` values, updated in the same transaction as every movement.
- `recompute()` replays each item's movements in `id` order and rebuilds both quantity and average cost using exactly the rules and rounding above: receipts apply the weighted average, cost corrections set the average, everything else changes quantity only.
- `/debug` (owner only) shows every item whose cached quantity or average cost differs from the replay, and a "Rebuild from ledger" button that overwrites the cache. On a healthy system the list is always empty; the dashboard shows a red banner if it is not.

### 4.6 Low stock

An item is low when it is active and `qty <= min_on_hand`. It gets a red "Low" badge in the items table and counts toward the dashboard figure. An active item at zero shows "Out of stock" instead.

### 4.7 Physical count

1. **Start** a session for one category or all. This creates a line for every active item in scope (plus inactive items that still have stock), storing the current quantity as `expected`. Starting is refused while another session is open.
2. **Enter** actual quantities. Work is saved as it is typed, so a session can be left and resumed. Variance (`actual − expected`) shows beside each line, coloured when not zero. A blank line means "not counted".
3. **Review** before posting: lines with a variance, lines not counted, and a warning listing any item that has had a movement since the session started, since its expected figure is now stale.
4. **Post** creates one adjust movement per line with a non-zero variance, with `qty_delta = variance`, the reason "count variance" and the session's document number. Blank lines and zero variances create nothing. A variance of −3 produces an adjustment of exactly −3. If an adjustment would take an item below zero, the post is refused and names the item.
5. A session can be **discarded** instead, which posts nothing. Posted and discarded sessions are read-only.

Counting is how reusable items are kept honest: count the linens and the chairs after a big event, and the shortfall posts as a variance.

### 4.8 Roles

| | Owner | Staff |
|---|---|---|
| Receive, use, count | Yes | Yes |
| Items list and item card | Full | Read-only, no cost or value columns |
| Movements ledger | Full | Read-only, no cost column |
| Create or edit items, adjustments, cost corrections | Yes | No |
| Dashboard, reports, settings, `/debug` | Yes | No |

Enforce this in `middleware.ts` **and** inside every server action and CSV route. Hiding a link is not enough. A staff member who opens a forbidden page is sent to `/use`.

---

## 5. Pages

A sidebar shows only the links the current role can use, plus the signed-in name and role.

1. **`/login`** — name and password. The password decides the role.

2. **`/dashboard`** (owner) — total active items; total stock value (sum of quantity × average cost), split into consumable and reusable; low-stock count linking to the shopping list; today's movements (count, and the latest few); a 7-day chart of peso value received and used per day.

3. **`/items`** — table with SKU, name, category, kind, unit, quantity on hand, minimum on hand, average cost, stock value and status badge. Search by SKU or name; filter by category, kind and status (all, low, out of stock, inactive); sortable. A row opens the **item card**: details, storage note, current figures, and the item's full movement history with a running balance. The owner also sees **Edit**, **Adjust quantity**, **Correct cost** and **Add item** (SKU, name, category, kind, unit, minimum on hand, storage note, optional opening quantity and cost). Quantity and average cost are never editable fields. An item's kind cannot be changed once it has a use movement.

4. **`/receive`** — supplier (from the list), receipt number, note, then line items: item (type-to-search by SKU or name), quantity, unit cost. Shows a line total and a grand total. Posting shows a confirmation with the document number and each item's new quantity.

5. **`/use`** — purpose (required), booking code or other reference (optional), note, then line items: item (consumables only in the picker) and quantity, with the quantity on hand shown beside each line and a warning as soon as a line exceeds it. Posting is blocked by rule 4.3.

6. **`/count`** — the open session if there is one, otherwise a "start a count" form and a list of past sessions. Inside a session: the entry grid described in 4.7, with expected quantity, actual input and variance per line, a search box, a "show uncounted only" toggle, and Review and Post.

7. **`/movements`** — the unified ledger, newest first: when, document number, type, item, quantity (signed, coloured), unit cost, reference, supplier or purpose, reason, who. Filter by item, type, purpose and date range. Paged, 50 rows at a time. Clicking a document number shows all lines posted together.

8. **`/reports`** (owner) — five reports, each shown on screen with a "Download CSV" button:
   - **Shopping list** — items at or below their minimum on hand, with the shortfall, the supplier and unit cost of their most recent receipt, and an estimated cost to restock to the minimum. Grouped by supplier.
   - **Usage by purpose (30 days)** — peso value of consumables used for each purpose, with share of the total and a grand total row.
   - **Most used (30 days)** — the top 20 consumables by quantity used in the last 30 days, with the value used and quantity now on hand.
   - **Losses and damage (90 days)** — every negative adjustment, including count variances, with item, quantity, value, reason and who, plus a total. This is where missing towels and broken glassware show up.
   - **Stock value by category** — number of items, total value and share of the total, with a grand total row. A second table lists unused consumables (assumption 15) with days since last movement and the value tied up.

9. **`/settings`** (owner) — categories, units and suppliers (add, rename, deactivate; nothing in use can be deleted); a bulk editor for minimum on hand (one table, all items, one Save).

10. **`/debug`** (owner) — the check and rebuild described in 4.5.

### CSV files

UTF-8 with a byte-order mark so Excel opens them cleanly; Windows line endings; fields quoted when needed; any text cell starting with `=`, `+`, `-` or `@` gets a leading apostrophe; SKUs written so Excel keeps leading zeros. File names like `shopping-list-2026-12-13.csv`.

---

## 6. Auth

- `/login` compares the password to `OWNER_PASSWORD` then `STAFF_PASSWORD` using timing-safe comparisons. The name is required, trimmed and limited to 40 characters.
- On success set a cookie holding the role, the name, an expiry and an HMAC-SHA256 signature made with `SESSION_SECRET`: `HttpOnly`, `SameSite=Lax`, `Secure` in production, 12-hour lifetime.
- The role and name written to each movement come from the cookie, never from the form.
- Five failed attempts from one IP locks login for 15 minutes (in-memory counter is fine). Include a logout button.
- Send `X-Robots-Tag: noindex` and `Cache-Control: no-store` on every page.

---

## 7. Seed data

Loaded automatically on first boot. Use a fixed random seed so every fresh database is identical. **Generate all stock through the same posting functions in `lib/stock.ts`,** with a seed-only option to set the timestamp, so the cache and ledger agree from the start.

- **36 items** across 6 categories, 6 each, with SKUs like `AMN-0001` and sensible units:
  - Guest Amenities (consumable): shampoo and soap sachets, tissue rolls, bottled water, and similar.
  - Cleaning Supplies (consumable): dishwashing liquid, floor cleaner, trash bags, detergent by the kilo, and similar.
  - Pool (consumable): chlorine by the kilo, test strips, and similar.
  - Kitchen and Coffee (consumable): ground coffee, sugar, creamer, paper cups, an LPG tank, and similar.
  - Linens (reusable): bath towels, bed sheets, pillowcases, tablecloths, and similar.
  - Event Equipment (reusable): chairs, round tables, drinking glasses, serving trays, and similar.
- **3 suppliers** with obviously fictional names and contact details.
- **60 days of movements** ending yesterday: an opening receipt for every item, further receipts at slightly different costs so average costs are not round numbers, and regular uses across all six purposes, some carrying a reference such as `VW-2611-0004`. A few busy items, and several consumables with no use in the last 60 days so the unused table has rows.
- **One posted count** about two weeks ago covering Linens, with three or four variances (both short and over).
- **Two manual adjustments** (broken glasses, a retired tablecloth) and **one cost correction**.
- **Exactly 6 active items low on stock** on the day of seeding, one of them at zero and at least one of them reusable.
- Movements by both roles and by three or four different names.

The seed finishes by running the check in 4.5 and counting low-stock items, and fails loudly if the ledger does not match or the count is not 6.

---

## 8. Tests (write these before the code they test)

In `tests/`, running against an in-memory database:

1. Receive 10 at ₱50 then 10 at ₱100: quantity 20, average cost ₱75.
2. Receiving into zero stock sets the average to the receipt cost; a receipt at a different cost into existing stock gives the hand-worked weighted average, including with decimal quantities.
3. A use reduces quantity and leaves average cost unchanged; its movement records the average cost at posting and the purpose.
4. Using 25 of an item with 20 on hand is rejected with a message naming the item and both numbers, and nothing is posted, including the other lines of the same posting.
5. The same item on two lines of one use is checked on the combined quantity.
6. A use line for a reusable item is rejected and nothing is posted; a use with no purpose, or "Other" with no text, is rejected.
7. A count line with a variance of −3 posts one adjust movement of −3 with the reason "count variance", for a consumable and for a reusable item; blank and zero-variance lines post nothing; average cost is unchanged.
8. A second count session cannot start while one is open; a discarded session posts nothing.
9. An adjustment that would take stock below zero is rejected.
10. A cost correction changes the average cost and not the quantity.
11. Movements cannot be updated or deleted (the database triggers raise an error).
12. After a mixed sequence of all the above, `recompute()` matches the cached quantity and average cost for every item. After deliberately corrupting one cached quantity, the check reports that item and the rebuild fixes it.
13. Submitting the same form key twice posts once.
14. Low stock: at the minimum is low; one thousandth above is not; an inactive item is never low.
15. Reports: the shopping list shortfall and restock estimate match hand-worked figures; usage by purpose sums to the total value used; most used ranks by quantity used in 30 days; losses lists only negative adjustments; unused stock ignores adjustments and excludes reusable items and items with no stock; stock value by category sums to the dashboard total.
16. Roles: a staff session is rejected by the item-editing, adjustment, settings and report-download actions.
17. Seed: the ledger check passes and exactly 6 items are low.

---

## 9. Design notes

- A working tool for a stockroom and a linen closet: fast, dense, legible. No decoration.
- **Staff will use this on a phone while standing at the shelves.** Receive, use and count must be comfortable at 375px wide: large inputs, numeric keypads for quantity and cost fields, type-to-search item pickers, the Post button pinned to the bottom of the screen. Recording a use of one item takes no more than four taps after the page opens.
- Keyboard-friendly on desktop: Enter adds the next line, Tab moves across a line, and focus returns to the item picker after each line.
- Quantities always show their unit ("20 pc", "2.5 kg") and drop needless zeros. Money shows as `₱1,234.50`.
- Status is never shown by colour alone: badges carry text ("Low", "Out of stock", "Inactive", "Reusable").
- Confirm before every post, summarising what will change. After posting, show the document number and a link to it in the ledger.
- Every table has a designed empty state with a next step. Nothing crashes on an empty database.
- Errors say what happened and what to do, in plain words.

---

## 10. Non-goals for this version

A link to the booking system, per-booking costing, tracking linens out to the laundry and back, tracking items by room or storage location, barcode scanning, purchase orders, selling items to guests, FIFO or batch and expiry tracking, back-dated movements, individual user accounts, blind counts, CSV import of items or movements, email or SMS alerts.

---

## 11. Build order

1. Database, schema, immutability triggers and `lib/qty.ts`.
2. The stock engine in `lib/stock.ts`. **Write the tests in section 8 first.** Then the seed, built on the engine.
3. Auth and roles.
4. Items table and item card.
5. Receive flow.
6. Use flow, with the block and the consumable-only rule.
7. Movements ledger.
8. Count workflow.
9. Adjustments, cost corrections and `/debug`.
10. Dashboard and reports with CSV downloads.
11. Settings.
12. Polish: empty states, mobile pass on receive, use and count.

Commit after each step. Run the tests and a production build before moving on.

---

## 12. Acceptance checklist

- [ ] A fresh clone plus `npm install` and `npm run dev` boots already seeded, with 6 low-stock items showing.
- [ ] Receive 10 at ₱50 then 10 at ₱100: average cost ₱75, quantity 20.
- [ ] Using 25 of a 20-quantity item is blocked with a readable error.
- [ ] A reusable item cannot be used, only received, counted or adjusted.
- [ ] Posting a count variance of −3 on towels shows an adjust movement of −3, and it appears in the losses report.
- [ ] Recompute-from-ledger matches the cached quantity for every item after all of the above.
- [ ] No movement can be edited or deleted, from the UI or directly in the database.
- [ ] A staff login cannot open reports, settings or the dashboard, cannot edit items, and sees no costs.
- [ ] All 5 report CSVs download and open cleanly in Excel.
- [ ] Receive, use and count are comfortable on a 375px-wide phone.
- [ ] `npm run db:empty` followed by a visit to every page shows empty states and no crashes.
- [ ] `npm run test && npm run build` passes from a clean checkout.

---

## Kickoff prompt

> Read SPEC.md and build it. Follow the build order in section 11 and write the tests in section 8 before the stock engine. Use the assumptions in section 2 without asking. Ask me only when the spec contradicts itself or cannot be built as written. After each build step, run the tests and tell me in two or three lines what now works.
