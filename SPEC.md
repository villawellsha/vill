# SPEC-04 — Booking system for Villa Wellsha Events and Staycation (MVP)

A fast, beautiful booking site plus a simple reservations console. Guests pick a package, a date and a time slot, see the exact price, and reserve by sending a GCash deposit and typing its reference number. Staff verify payments, see the calendar, and can never double-book a hall or a room. There is no payment gateway in this version.

**How to use this file:** put it in an empty repo, read it fully, then build in the order given in section 11. Section 2 lists the assumptions already made for you; build on them without asking. Ask the owner only when something here contradicts itself or cannot be built as written.

---

## 1. Stack (do not deviate)

- Next.js 15 App Router, TypeScript (strict), Tailwind CSS, shadcn/ui.
- Database: `node:sqlite` (built into Node, no native add-on). Requires Node 22.13 or later; put that in `engines` and `.nvmrc`.
- One singleton connection in `lib/db.ts`. Database file at `data/villa.db` (git-ignored). `PRAGMA journal_mode = WAL` and `PRAGMA foreign_keys = ON` on open.
- No Docker, no cloud services, no payment SDK, no email or SMS provider, no ORM, no file uploads.
- All database access happens on the server (server components, server actions, route handlers). Never import `lib/db.ts` from a client component.
- Validation with zod on every server action input.
- Tests with Vitest, using an in-memory database (`:memory:`).
- Currency is Philippine peso stored as whole-peso integers and shown as `₱10,000`. Timezone is `Asia/Manila` everywhere; "today" always means the Manila date.

### Environment variables

| Name | Purpose |
|---|---|
| `ADMIN_PASSWORD` | The single staff password |
| `SESSION_SECRET` | Key for signing the admin cookie (HMAC-SHA256) |
| `NEXT_PUBLIC_SITE_URL` | Public address of the site, used to build the guest's booking link |

Provide `.env.example`. Admin login must fail with a clear error if `ADMIN_PASSWORD` or `SESSION_SECRET` is missing.

### Scripts

`npm run dev`, `npm run build`, `npm run start`, `npm run seed` (wipes and reseeds), `npm run test`, `npm run lint`.

---

## 2. Business facts and assumptions

### 2.1 Facts (from the owner's current site — use exactly, do not embellish)

| Field | Value |
|---|---|
| Name | Villa Wellsha Events and Staycation |
| Address | Lot 8 Block 8, No. 107 Morena St., Villa Verde Homes, Novaliches, Quezon City |
| Mobile | 0968 273 8715 |
| Email | villawellsha@gmail.com |
| Booking code prefix | `VW` |

Packages (these go in the seed, section 7):

| Code | Package | Group | Guests | Time slots | Price | Damage deposit |
|---|---|---|---|---|---|---|
| `fra` | Function Room A | Celebrate | 40–50 | Day 8:00 AM–2:00 PM, Night 4:00 PM–10:00 PM | ₱10,000 flat | ₱5,000 |
| `frb` | Function Room B | Celebrate | 20–30 | Day 8:00 AM–2:00 PM, Night 4:00 PM–10:00 PM | ₱6,000 flat | ₱5,000 |
| `corp` | Corporate Day Meeting | Celebrate | 20–50 | 8:00 AM–4:00 PM | ₱720 per guest | ₱5,000 |
| `stay2` | Staycation – 2 Rooms (day use) | Stay | 15–20 | 8:00 AM–10:00 PM | ₱400 per guest | ₱2,000 |
| `stay1` | Staycation – 1 Room (day use) | Stay | 10–20 | 8:00 AM–10:00 PM | ₱400 per guest | ₱2,000 |
| `room` | Overnight Room | Stay | 2–4 | 2:00 PM to 12:00 NN next day | ₱1,500 for 2 guests | ₱1,000 |

Payment terms: reserve with a 50% deposit by GCash. The balance and the refundable damage deposit are due 24 hours before the booking starts. A booking made within 2 days of its date is paid in full to confirm. Online bookings open from tomorrow; same-day bookings are made by staff.

Never state anything about the villa that is not in this file or in `content/site.ts`: no invented amenities, awards, reviews, ratings or guest counts.

### 2.2 Assumptions already decided

These fill gaps. Build on them; they are listed so the owner can change them later. Items marked **confirm** are guesses about the business that the owner should check before launch — keep each one in a single obvious place (the seed or settings).

1. **Spaces.** Two halls: "Lounge / Living Hall" (up to 50) and "Long Hall + Veranda Dining" (up to 100). Guest rooms are interchangeable and counted, not named. The pool, kitchen and courtyard are shared and never block a booking.
2. **Which package uses which space** — **confirm**: `fra`, `corp`, `stay2` and `stay1` use the Lounge Hall; `frb` uses the Long Hall; `room` uses no hall. Rooms needed: `fra` 2, `frb` 1, `corp` 0, `stay2` 2, `stay1` 1, `room` 1.
3. **Total guest rooms is 3** — **confirm**. Stored in settings.
4. **Preparation time is 120 minutes** after every booking, for the hall and rooms it used. Stored in settings.
5. **Overnight Room price** — **confirm**: ₱1,500 covers 2 guests; each extra guest (up to 4) adds ₱500. Stored on the package as an extra-guest fee.
6. **Overnight stays are one night per booking.** A guest who wants two nights books twice.
7. **GCash reference is required to reserve.** The guest sees the amount and the GCash number, sends the payment, then types the reference before submitting. No screenshot upload.
8. **A date is held as soon as the booking is submitted,** before staff verify the payment. Rejecting the payment cancels the booking and frees the date.
9. **The damage deposit is not part of the price.** It is tracked separately: collected before the event, then returned or (partly) kept, with a note.
10. **Cancellation money is decided by staff.** The system records refunds and credits but does not compute them. The one stated policy (cancel 30 or more days ahead and the deposit is kept as a rebooking credit) is shown as text and applied by staff as a manual credit.
11. **Guests can book up to 12 months ahead.** Stored in settings.
12. **Site copy** (welcome text, occasions, offers, house rules, privacy notice, gallery) lives in `content/site.ts` and is not editable from the admin in this version. Photos live in `public/photos/`; ship neutral placeholders until the owner adds real ones.

---

## 3. Data model

`created_at` and `updated_at` are ISO 8601 UTC `TEXT`. Booking start and end are Manila local time as `TEXT` in the form `YYYY-MM-DD HH:MM`. Money is `INTEGER` whole pesos.

```
halls         id, name, capacity, active

packages      id, code UNIQUE, name, group_name ('celebrate'|'stay'),
              summary, inclusions JSON (array of strings),
              hall_id FK NULL, rooms_needed,
              pricing ('flat'|'per_guest'|'base_plus_extra'),
              price,                 -- flat total, per-guest rate, or base price
              base_guests NULL, extra_guest_fee NULL,   -- for base_plus_extra
              min_guests, max_guests, damage_deposit,
              image, active, sort_order

package_slots id, package_id FK, label, start_time 'HH:MM', end_time 'HH:MM',
              ends_next_day (0|1), active

bookings      id, code UNIQUE ("VW-YYMM-####"),
              token_hash UNIQUE,                 -- SHA-256 of the guest's secret link token
              package_id FK, slot_id FK, hall_id FK NULL, rooms_needed,
              event_date 'YYYY-MM-DD', start_at, end_at,
              guests, occasion NULL,
              customer_name, mobile, email NULL, notes NULL,
              package_snapshot, slot_snapshot,   -- names at time of booking
              price_total, deposit_due, damage_deposit,
              status ('pending'|'confirmed'|'completed'|'cancelled'),
              source ('online'|'staff'),
              admin_notes NULL, cancel_reason NULL,
              idempotency_key UNIQUE, created_at, updated_at

payments      id, booking_id FK,
              kind ('deposit'|'balance'|'full'|'damage_deposit'
                    |'damage_refund'|'refund'|'credit'),
              amount, method ('gcash'|'cash'), reference NULL,
              status ('submitted'|'verified'|'rejected'),
              note NULL, created_at, verified_at NULL

blocks        id, hall_id FK NULL,               -- NULL = whole villa
              start_at, end_at, reason, created_at

settings      key PRIMARY KEY, value
              -- gcash_number, gcash_name, deposit_percent, full_payment_days,
              -- prep_minutes, guest_rooms_total, max_days_ahead
```

Indexes: `bookings(event_date, status)`, `bookings(status, created_at)`, `bookings(hall_id, start_at)`, `payments(booking_id)`, `payments(reference)`, `package_slots(package_id)`.

**Booking code:** `VW` + `-` + two-digit year + two-digit month of creation (Manila time) + `-` + a four-digit sequence that restarts each month, for example `VW-2612-0001`. Generate inside the booking transaction.

**Packages and slots are never hard-deleted once a booking uses them.** "Delete" in the admin sets `active = 0`.

---

## 4. Core rules

Put these in `lib/availability.ts`, `lib/pricing.ts` and `lib/bookings.ts` as functions that can be tested without the UI.

### 4.1 Availability

A booking occupies its hall (if any) and its number of rooms from `start_at` until `end_at` plus the preparation time. Call that the busy window. Only `pending` and `confirmed` bookings count; `cancelled` ones never do, and `completed` ones are in the past.

A package slot on a date is **available** when all of these hold:

1. The date is from tomorrow up to `max_days_ahead` (staff bookings may also use today and past dates).
2. The package and slot are active.
3. **Hall:** no other booking of the same hall has a busy window that overlaps this booking's busy window.
4. **Rooms:** at every moment of this booking's busy window, rooms needed by overlapping bookings plus this booking's `rooms_needed` is no more than `guest_rooms_total`.
5. **Blocks:** no block for this hall, or for the whole villa, overlaps the booking's start-to-end time.

Two windows overlap when each starts before the other ends. Windows that only touch do not overlap.

Worked examples with the seed values (preparation 120 minutes, 3 rooms):

- Function Room A Day (8:00 AM–2:00 PM) is busy until 4:00 PM, so Function Room A Night (4:00 PM) on the same date **is** available.
- Corporate Day Meeting (8:00 AM–4:00 PM) is busy until 6:00 PM, so Function Room A Night (4:00 PM) on that date is **not** available: same hall.
- Function Room A Day (2 rooms) and Function Room B Day (1 room) on the same date are both available: different halls, 3 rooms in total.
- With those two booked, an Overnight Room for that date (from 2:00 PM) is **not** available, because all 3 rooms are busy until 4:00 PM.
- An Overnight Room for the 10th ends 12:00 NN on the 11th and is busy until 2:00 PM, so an Overnight Room for the 11th (from 2:00 PM) can use the same room.

The calendar shows each date as **Open** (every active package has a free slot), **Some packages taken**, or **Fully booked**.

### 4.2 Price

The browser sends only the package, slot, date and guest count, plus the guest's details. **The server never trusts prices or totals from the browser.**

- Guest count must be between the package's `min_guests` and `max_guests`.
- `flat`: total = `price`.
- `per_guest`: total = `price` × guests.
- `base_plus_extra`: total = `price` + `extra_guest_fee` × (guests − `base_guests`), never less than `price`.
- `deposit_due` = total × `deposit_percent`, rounded up to a whole peso. If the booking date is within `full_payment_days` (2) days of today, `deposit_due` = total.
- Worked examples: Function Room A, 45 guests → **₱10,000**, deposit **₱5,000**. Corporate Day Meeting, 20 guests → 20 × ₱720 = **₱14,400**, deposit **₱7,200**. Staycation – 2 Rooms, 15 guests → **₱6,000**, deposit **₱3,000**. Overnight Room, 2 guests → **₱1,500**, deposit **₱750**; 3 guests → **₱2,000**. Function Room B booked for the day after tomorrow → pay **₱6,000** in full.

### 4.3 Making a booking

In one `BEGIN IMMEDIATE` transaction:

1. Load the package and slot. Reject if either is inactive or missing.
2. Check availability (4.1) inside the transaction. If it fails, roll back and say the slot was just taken.
3. Compute the price and deposit (4.2) from database values.
4. Insert the booking as `pending`, with name snapshots, and insert the first payment (`deposit`, or `full` when the whole amount is due) with status `submitted` and the GCash reference.

Two guests submitting the same hall, date and slot at the same moment results in exactly one booking.

The form carries a random idempotency key generated when the page loads. A second submit with the same key returns the existing booking instead of creating another.

On success, generate a random 32-byte token, store only its SHA-256 hash, and redirect the guest to `/booking/[token]`. The token is never stored or logged in plain form.

### 4.4 Payments

- A GCash reference is 8 to 20 letters or digits. **The same reference cannot be used on two payments**, unless the earlier one was rejected. Tell the guest plainly when a reference has already been used.
- **Paid** = sum of verified `deposit`, `balance`, `full` and `credit` payments, minus verified `refund` payments. **Balance** = `price_total` − paid. Damage-deposit payments are tracked separately and never count toward the price.
- The balance and the damage deposit are due 24 hours before `start_at`. Show a booking as **overdue** when that time has passed and either is unpaid.
- From their booking page a guest can submit a GCash reference for the balance and for the damage deposit. Staff can record any payment, including cash.
- Staff verify or reject each submitted payment. A verified payment cannot be edited, only corrected with a new entry.

### 4.5 Status flow

| From | Action | To |
|---|---|---|
| pending | staff verify the first payment | confirmed |
| pending | staff reject the first payment | cancelled |
| confirmed | mark completed (allowed only once the event has started) | completed |
| pending, confirmed | cancel (reason required) | cancelled |

Any other change is rejected on the server. `completed` and `cancelled` are final. Cancelling frees the hall and rooms immediately. Cancelling never deletes payments; staff record a refund or a credit as a new payment entry.

### 4.6 Blocks

Staff can block a hall or the whole villa for a date and time range, with a reason (maintenance, private use). A block cannot be created over an existing `pending` or `confirmed` booking of that space; the error names the booking.

### 4.7 Booking validation (server side)

- Name required. Mobile is a Philippine mobile number (`09XXXXXXXXX` or `+639XXXXXXXXX`). Email optional, valid if given.
- Package, slot and date valid and available. Guests a whole number within the package's limits.
- GCash reference required for online bookings.
- The guest must tick "I agree to the house rules".
- Hidden honeypot field; silently drop submissions that fill it.

---

## 5. Public site

Shared: header with logo, Stay & Celebrate, Availability, Offers, House Rules, Contact, and a "Book now" button; footer with address, mobile, email and links to the house rules and privacy notice.

1. **`/`** — hero with one promise and a quick availability check (date + package, leading to `/availability`); welcome band; Celebrate packages; Stay packages; occasions; offers; closing call to action.
2. **`/packages`** and **`/packages/[code]`** — what is included, time slots, spaces reserved, payment terms, and the price. Per-guest packages have a price calculator: a guest-count stepper that updates the total and the deposit.
3. **`/availability`** — month calendar with the Open / Some packages taken / Fully booked states and a package filter. Choosing a date lists each package's slots as available or taken, each available one linking to `/book` with package, slot and date filled in. Month, package and date are kept in the URL.
4. **`/book`** — five steps on one page: Package → Date and time → Guests → Your details → Review and pay.
   - A "Your booking" summary stays visible and updates at every step: package, date, slot, guests, total, deposit due now, balance and damage deposit due later with their due date.
   - The date step shows only available slots, checked against the server.
   - The last step shows the GCash number and account name, the exact amount to send, the reference field, and the house-rules checkbox.
   - If the slot is taken while the guest is filling the form, keep them on the page with everything they typed and ask them to pick another slot.
5. **`/booking/[token]`** — the guest's private page: code, status in plain words ("We're checking your payment", "Confirmed"), package, date and time, guests, payments made, balance and damage deposit with due date, forms to submit a reference for each, the address, and the house rules. Not indexed. An unknown token shows a plain "not found" page. The booking code alone never opens a booking.
6. **`/rules`**, **`/privacy`**, **`/contact`**, **`/promos`** — from `content/site.ts`. Contact has tap-to-call, email and an "Open in Maps" link.

---

## 6. Admin console (`/admin`)

### Auth

- `/admin/login` takes the password and compares it to `ADMIN_PASSWORD` with a timing-safe comparison.
- On success set a cookie holding an expiry and an HMAC-SHA256 signature made with `SESSION_SECRET`: `HttpOnly`, `SameSite=Lax`, `Secure` in production, 7-day lifetime.
- `middleware.ts` protects every `/admin` route except the login page. Every admin server action and route handler also verifies the cookie itself.
- Five failed attempts from one IP locks login for 15 minutes (in-memory counter is fine). Include a logout button.
- Send `X-Robots-Tag: noindex` on `/admin` and `/booking`. Never write guest names, mobile numbers, tokens or GCash references to the server log.

### Pages

7. **`/admin`** — payments waiting to be verified; today's and tomorrow's bookings in time order; bookings with an overdue balance or damage deposit; money verified this month.
8. **`/admin/calendar`** — month view with every booking and block per day, coloured by hall; a day view listing each hall and the rooms in use by time. Starts a staff booking or a block from a chosen day.
9. **`/admin/bookings`** — table with code, event date and slot, package, guest name, guests, total, paid, balance and status; filter by status and by date range; search by code, name or mobile; soonest event first. A row opens the detail: everything about the booking, the payment list with verify and reject buttons, record-a-payment form, damage deposit collected and returned, the status buttons allowed by section 4.5, internal notes that save without changing status, and a button that makes a new guest link (replacing the old one). Cancel asks for a reason and confirmation.
10. **`/admin/bookings/new`** — staff booking for phone and walk-in guests: same rules as section 4, except today and past dates are allowed, the first payment may be cash, and it may be saved as `confirmed` straight away.
11. **`/admin/packages`** — edit name, summary, inclusions, guest limits, pricing, damage deposit, hall, rooms needed, active, and the time slots. Price changes never alter existing bookings.
12. **`/admin/settings`** — GCash number and account name, deposit percent, full-payment days, preparation minutes, total guest rooms, how far ahead guests can book.

---

## 7. Seed data

`npm run seed` must produce a site that looks real on first run.

- **Halls, the 6 packages and their slots** exactly as in section 2.1 and assumptions 2 to 5.
- **Settings:** deposit 50%, full payment within 2 days, preparation 120 minutes, 3 guest rooms, 365 days ahead, GCash `0917 000 0000` under "Villa Wellsha" (placeholder number).
- **18 bookings** from 30 days back to 45 days ahead, relative to the day the seed runs: every status, every package, both sources, with payments in every state (deposit waiting, deposit verified, fully paid, damage deposit collected and returned, one rejected, one refund, one overdue balance). Guest names and mobile numbers are obviously fictional. No two seeded bookings may break section 4.1, and all totals must follow section 4.2.
- **2 blocks:** one hall maintenance day and one whole-villa day.
- **Images:** neutral placeholder images generated into `public/photos/`. Do not download or hotlink photos from other websites.

---

## 8. Tests (write these before the code they test)

In `tests/`, running against an in-memory database:

1. Every worked example in section 4.1 gives the stated answer.
2. Two bookings for the same hall, date and slot: the first succeeds, the second is rejected and changes nothing.
3. Rooms: bookings that fit within the room total succeed; the one that would exceed it is rejected, including across an overnight stay.
4. A cancelled booking frees its hall and rooms; a block makes its space unavailable; a block over an existing booking is rejected.
5. Every worked example in section 4.2 gives the stated total and deposit, and guest counts outside the limits are rejected.
6. Totals are computed from database prices even when the request claims different ones.
7. A booking within 2 days of its date requires full payment.
8. Snapshots: changing a package's name and price after a booking leaves the booking unchanged.
9. A GCash reference cannot be reused, except after the earlier payment was rejected.
10. Paid and balance: only verified payments count, refunds subtract, damage-deposit entries never count toward the price.
11. Status flow: every row of the table in section 4.5 is allowed, and a sample of others are rejected.
12. The same idempotency key submitted twice creates one booking.
13. The booking link: the stored value is a hash, the right token finds the booking, a wrong token and the booking code do not.
14. Booking code format and monthly sequence.
15. Dates: today and earlier are rejected online but allowed for staff; dates beyond the limit are rejected.

---

## 9. Design and performance

- **Calm, warm and premium, not a template.** A distinctive pairing of heading and body fonts (loaded with `next/font`), a restrained palette with one confident accent defined as CSS variables and shadcn theme tokens, generous spacing, and photography as the star.
- **Mobile first.** Most guests arrive from Facebook on a phone. Design at 375px wide first, then scale up. The whole booking can be done with one thumb: large tap targets, the Continue and Reserve buttons pinned to the bottom of the screen, the right keyboard for the mobile and reference fields, a calendar that is easy to tap.
- **Performance:** the homepage must score 90 or higher on Lighthouse mobile performance, measured against a production build. Use `next/image` with correct sizes, give the hero image priority, lazy-load everything below it, render pages on the server, and keep client-side code to the calendar, price calculator and booking form.
- **Empty states are designed.** With an empty database, the homepage, packages, availability, booking page and every admin page show a helpful message and a next step, never an error.
- **Money and dates are always unambiguous:** `₱14,400`, `Sat, 12 Dec 2026`, `8:00 AM–2:00 PM`.
- **Motion** is subtle and respects `prefers-reduced-motion`.
- **Admin** is plain, dense and fast. Clarity over style.
- Accessible by default: visible focus, labelled fields, readable contrast, the calendar and booking steps usable by keyboard, availability never shown by colour alone.

---

## 10. Non-goals for this version

Payment gateway, screenshot uploads, SMS and email, guest accounts, multiple staff logins and roles, promo codes and add-on extras, multi-night stays in one booking, caterer and supplier bookings, automatic refund calculation, reviews, editing site copy from the admin.

---

## 11. Build order

1. Project setup, database schema and seed.
2. Availability, pricing, booking and payment logic. **Write the tests in section 8 first.**
3. Public pages: home, packages, package detail, rules, privacy, contact, offers.
4. Availability calendar and the booking flow, ending at the guest's booking page.
5. Admin auth, dashboard, bookings list and detail with payment verification.
6. Admin calendar, staff bookings and blocks.
7. Packages and settings.
8. Design pass: premium, not template-like.
9. Lighthouse pass on the homepage.

Commit after each step. Run the tests and a production build before moving on.

---

## 12. Acceptance checklist

- [ ] A guest can pick a package, date, slot and guest count, submit a GCash reference, and the booking appears in `/admin/bookings` as "pending" with the correct total and deposit.
- [ ] That slot immediately shows as taken on `/availability`, and comes back when the booking is cancelled or its payment is rejected.
- [ ] The same hall cannot be booked twice for overlapping times, including the preparation time, and rooms never exceed the total.
- [ ] Corporate Day Meeting for 20 guests shows ₱14,400 with a ₱7,200 deposit; a booking 2 days away asks for the full amount.
- [ ] Verifying the deposit turns the booking "confirmed"; the guest's page then shows the balance and damage deposit with their due date.
- [ ] A GCash reference that was already used is refused with a clear message.
- [ ] Editing a package's price in the admin does not change any existing booking.
- [ ] The guest's booking page opens only with its secret link, never with the booking code.
- [ ] Every `/admin` page and action is unreachable without logging in.
- [ ] On a phone at 375px wide, the whole booking works one-handed.
- [ ] An empty database shows designed empty states, not a crash.
- [ ] The homepage scores 90 or higher on Lighthouse mobile performance.
- [ ] `npm run seed && npm run test && npm run build` passes from a clean checkout.

---

## Kickoff prompt

> Read SPEC.md and build it. Follow the build order in section 11 and write the tests in section 8 before the availability and booking logic. Use the facts and assumptions in section 2 without asking, and never invent facts about the villa. Ask me only when the spec contradicts itself or cannot be built as written. After each build step, run the tests and tell me in two or three lines what now works.
