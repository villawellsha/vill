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
| `PAYMENT_PROVIDER` | server only | Which payment gateway to use. Only `paymongo` is built; empty means `paymongo` |
| `PAYMENT_SECRET_KEY` | server only | The gateway's secret API key. Unset: online payment and online booking are off, and the site says so |
| `PAYMENT_WEBHOOK_SECRET` | server only | The signing secret of the gateway webhook that points at `/api/webhooks/payments`. Unset: same as above |

There is no service-role key in this deployment. `SUPABASE_SERVICE_ROLE_KEY` from SPEC §8.1 is
replaced by `DATABASE_URL`. Online payment needs both payment keys and `DATABASE_URL` (the webhook
writes through it); with any of them missing it is off.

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
- Paid reservations, the booking code and refunds arrive with steps 12 and 13.
- The applicant is told in the app (and by email when email is set up). When that cannot be done, the screen says so.

### Step 9: leasing (rules 13 to 19 and 52)

- **Approving an application** now also makes the tenant record (once per person) and one draft lease, prefilled from the unit or bed: rent, deposit and advance (months × rent), the dates asked for, and the start date's day as the due day (rule 13).
- **Leases** (`/admin/leases`, office staff only): set a draft's terms, attach the signed contract (private bucket, in the tenant's folder), activate, record notice, end, and decide requests.
- **Activation** is one database transaction (rule 14): the place becomes Occupied, the tenant's hold is marked converted, the deposit, advance and rent charges are created, and the inquiry it came from is marked Won. It is refused while another lease is active on the place, while it is held for someone else, or while it is not available.
- **Rent charges** (rule 15) are one per calendar month, due on the lease's due day. A first or last part month is rent ÷ days in that month × days occupied, rounded to the centavo. The whole computation is `rentals.rent_schedule()`; the scheduled job `create_missing_rent_charges` adds any that are missing and is safe to run twice.
- A charge is never edited or deleted, and its status changes only inside a rule (rule 16). Payments arrive with step 10; until then every charge is unpaid or void.
- After activation the rent, dates, tenant and place do not change in place, for any connection (rule 17).
- **Notice to vacate** (rule 18) sets the notice date and the last day, shows the place as On notice with the day after as its "available from", voids rent after the last day and charges the last month by the day.
- **Ending** (rule 19) voids unpaid charges for anything after today and returns the place to Available. Until the move-out checklist exists (step 15), a lease can be ended on or after its last day; to end it sooner, record notice with the earlier last day first.
- **Requests** (rule 52): a tenant asks on `/account/lease` to extend or to move out early; staff approve or decline with a reason. An approved extension moves the end date and adds rent charges; an approved early move-out applies rule 18. The fee for either is a setting and becomes one charge linked to the request.
- **My lease** (`/account/lease`): terms, contract, charge schedule, requests. Paying and receipts arrive with steps 10 to 12.
- The scheduled job `alert_leases_ending` tells the office and the tenant once when a lease ends within the number of days in settings.
- Four settings were added under "Leasing": lease ending alert (30 days), notice period (30 days), extension fee (₱0) and early move-out fee (₱0). The owner should confirm them (SPEC §11, item 8).
- Not built yet, each with its own step: the move-in and move-out checklists (15), payments and receipts (10 to 12), the holding fee credited at activation (13), Maintenance after a lease ends with a blocking ticket open (16).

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

## What is built (phase D: build steps 10 to 13)

### Step 10: offline billing (rules 16, 18, 30, 37 to 41)

- **Recording a payment** (`/admin/leases/<id>` and `/admin/finance`, office staff only): cash, bank transfer or e-wallet, with the amount, the date and a reference. A payment is never edited or deleted. It cannot be more than what the lease owes.
- **Rule 37**: the money goes to the charges the payer named first, then to the oldest due date. On the same due date the order is rent, advance, deposit, utilities, late fee, damage, other. What went where is kept in `payment_allocations`, which is append-only.
- **Rule 16**: a charge's status (unpaid, part paid, paid) is worked out from those rows inside the database; no screen and no connection sets it by hand.
- **Rule 38**: each confirmed payment gets one receipt, numbered from one database sequence (`R-000123`). The receipt keeps its lines and the business details as they were that day. The numbers always rise and never repeat; the spec does not ask for them to be gap-free and they are not guaranteed to be.
- **Rule 41**: `ledger_entries` gets one row per movement of money and cannot be changed.
- **Voiding a charge**: staff, with a reason. A charge that has a payment on it needs an admin; its money stays on the payment as "not yet applied" and staff apply it to another charge of the lease. Rent is not voided by hand; it follows the lease dates.
- **Rule 18, completed**: when a new last day leaves a rent charge covering days after it, that charge is voided even when paid, and the released money is applied again, oldest first.
- **Rule 39**: the scheduled job `add_late_fees` adds one late fee per rent charge that is still owed after the due date plus the grace days (percent of the rent charge, or a fixed amount, from settings). It never adds a second one.
- **Rule 40**: the scheduled job `send_payment_reminders` tells the tenant before the due date, on it and after it, each once per charge. The days before and after are two new settings (3 and 3).
- **Finance** (`/admin/finance`): what is owed, payments and receipts, the ledger.
- A new business detail, "How to pay offline", is shown to tenants with their charges. It is empty until the owner fills it in.
- How the one-month advance is used for the final month is not in the spec. Nothing does it automatically; it is an open question for the owner.

### Step 11: tenant portal and proofs of payment (rules 27, 30, 33)

- **Charges and payments** (`/account/payments`): what the tenant owes on each lease, how to pay offline, a form to send a proof of a bank transfer or e-wallet payment, every payment with its status, and a link to each receipt (`/account/receipts/<id>`).
- A proof is a photo, screenshot or PDF. It goes from the browser straight to the private bucket under the tenant's own folder (`<user id>/proofs/<random>.<ext>`) and is opened only through a link that lasts 10 minutes. The storage policies of step 3 already cover it; nothing in storage changed.
- **Rule 30**: a proof is a payment in `pending_review`. Nothing is counted: no charge changes, no receipt, no ledger row.
- **Rule 33**: office staff review it on `/admin/finance/proofs`. Approving confirms the payment (applied oldest first, one receipt, one ledger row). Rejecting needs a reason, which the tenant sees; the charges stay as they were and the tenant can send a new proof.
- The tenant types the amount they sent. It is their claim about a transfer made outside this site; staff compare it with the file and the bank or e-wallet account before approving. It cannot be more than the lease owes.
- Rate limit (SPEC §7): five proofs an hour per person, and at most ten waiting for review per lease.
- Cash is not sent as a proof: it is paid at the office, which records it.
- Requests to extend or to move out early stay on **My lease** (step 9). An early move-out request is the tenant's notice; there is no separate "notice" request.

### Step 12: payment gateway (rules 28, 29, 31, 32, 36)

- **Off by default.** With `PAYMENT_SECRET_KEY` or `PAYMENT_WEBHOOK_SECRET` unset, tenants are told online payment is not available and are offered the offline ways only; the webhook answers 503; nothing is ever marked paid. Finance → Online orders shows whether it is on and why not.
- **The gateway is behind one interface** (`lib/payments/gateway.ts`): start a hosted checkout, close one, verify a webhook, refund, look a refund up. PayMongo is the one provider built (Checkout Sessions, Refunds, webhooks signed with HMAC-SHA256). It was written from the provider's published API and tested against a stand-in; it has **not** been run against the real service, because no keys exist yet. Do that in the gateway's test mode before going live. The hosted page offers GCash, Maya and cards; the owner should confirm that list (SPEC §11, item 9).
- **Rule 28**: the tenant ticks charges on `/account/payments`; the form sends which charges and no amount. `rentals.create_charges_order()` reads what is still owed on each and fixes the order's total.
- **Rule 29**: an order is a fixed list paid by one person. It expires after the minutes in settings (30). Starting a new checkout for the same lease cancels the one left open. Money that still arrives for an order that is expired, cancelled or already paid is recorded, applied to nothing, and refunded in full automatically.
- **Rule 32**: card or wallet details are typed on the gateway's page and never reach this site. The page the payer returns to (`/account/orders/<id>`) only shows what the database says. A payment is counted when the gateway's signed message reaches `/api/webhooks/payments`; a bad signature is refused with 401 and nothing is stored.
- **Rule 31**: each event id is stored in `webhook_events` under a unique constraint, in the same transaction as the work. A second delivery answers 200 and changes nothing. What is kept of an event is its id, its type, the gateway's ids and the amount: never the body, a card detail or a name. The amount must equal the order's own total, or nothing is recorded and the office is told.
- **Rule 36, refunds** (on a payment's page in Finance): through the gateway, or handed back by the office. Staff may refund up to the limit in settings on one payment (₱5,000); more needs an admin. A refund is never more than what was paid. When it succeeds, it first takes money the payment has not applied, then comes off its charges, the latest due first; those charges are owed again, the ledger gets one row, and the order is marked refunded once nothing of it remains paid.
- **A refund is never sent twice.** It is marked as sent before the gateway is asked. If the gateway gives no clear answer, the refund waits, the office is told to look it up in the gateway's dashboard, and an admin settles it by hand on Finance → Refunds.
- Scheduled jobs `expire_unpaid_orders` and `retry_pending_refunds` are registered. Expiry is also checked when a tenant opens their payments or a checkout, because the scheduled route runs once a day on the current plan.
- Finance gained **Refunds**, **Online orders** and **Webhook events**.

### Step 13: online booking (rules 34, 35, 42 to 50)

- **When "Book now" shows.** A listing's main action is "Book now" only when the place is available, published, marked bookable online with a holding fee above zero (rule 42), a cancellation policy is in force, **and** online payment is switched on. Otherwise it is "Apply", with no payment; when only the site's side is missing, the listing says online booking is not available right now.
- **Cancellation policies** (Settings → Cancellation policies, admin only). A policy is a list of lines: with at least so many days left before the move-in date, so many percent of the holding fee is returned. One policy is in force at a time. **None is seeded**: the owner decides it (SPEC §11, item 5), and until an admin adds one and puts it in force, nothing can be booked online.
- **Booking flow** (`/listings/<id>/book`): details, review of the move-in cost and the policy, then payment on the gateway's page, then the confirmation with the booking code on `/account/orders/<id>` and under My bookings.
- **Rule 43**: starting checkout makes a `pending_payment` reservation and sets the place `reserved` in the same transaction, under a lock on the unit or bed, so a second person is refused. One person has one unpaid booking at a time. If the fee is not confirmed within the order's lifetime, the order and the reservation expire together and the place is available again; nothing was charged.
- **Rule 44**: the fee is read by the database. The form sends back the fee the page showed only so the database can compare it: if the fee changed in between, the booking is refused and nothing is charged. The breakdown is saved on the reservation as it was shown.
- **Rules 45 and 46**: when the gateway's signed message confirms the fee, the reservation becomes `active`, gets its booking code, and is held for the days in settings (3). A code is eight characters with no 0, O, 1, I or L, unique, and never changes. Staff holds get a code too, so they can be checked in the same way.
- **Rules 34, 47, 48, 50**: each reservation keeps the policy as it stood when it was made. When a paid booking is cancelled (by the tenant or by staff), or its hold runs out, the refund due under that snapshot is opened in the same transaction: fee × percent for the days left before the move-in date, rounded down to the centavo. A decline by staff (of the booking or of its application) always returns all of it. The refund is sent to the gateway at once when a person ends the booking; the scheduled run sends any that were not. My bookings shows what cancelling today would return before the tenant confirms.
- **Rule 35**: activating a lease from a reservation turns the holding-fee payment into a payment on that lease and applies it to the first rent charge, once. If the fee is larger than that charge, the rest stays on the lease as money not yet applied, for staff to apply.
- **Rule 49, check-in** (`/admin/check-in`, for office staff and for a caretaker on their own properties): look the booking up by code, then check in. It is refused until the lease is active and the charges due at move-in are paid: the deposit, the advance, the first rent charge, and anything else due by the start date. A caretaker has no read of the reservations table; the lookup answers for one code at a time and says "no booking has that code" for a booking of another property. Check-in records the time and who did it. The move-in checklist it will open is build step 15 and is **not built yet**.
- Scheduled job 1 now also expires the reservations of unpaid orders, and job 2 opens the refunds due on expired holds. Unpaid checkouts are also expired when a listing, the booking page, My bookings or a checkout is opened. Holds past their time expire on the scheduled run only.
- **Not decided here:** how the advance rent is used for the final months of a lease. The spec does not say, so nothing does it automatically; staff apply money to charges by hand in Finance.

## What is built (phase E: build steps 14 to 17)

### Step 14: assets, keys and meters, and utility charges (rules 23 to 27)

All three live on the unit page and the bed page in Inventory (meters on the unit page only). Office staff do everything; a caretaker sees them for assigned properties, and records keys and readings.

- **Assets.** Furniture and appliances of a unit or bed. Office staff add, edit, mark as removed, and delete one added by mistake. **Rule 25**: the condition (Good, Fair, Damaged, Missing) is not a field anyone can type into. It changes only through a checklist (step 15) or a maintenance ticket (step 16), and each change is one line in `asset_condition_log` with what caused it.
- **Keys, rule 23.** Each key handed out, returned, lost or replaced is one line in `key_log`, which is never edited. A key is known by its name on that unit or bed ("Front door 1"). A key handed to the tenant is tied to the active lease, and **that lease cannot be ended while the key is still out**; the key is returned, or office staff mark it lost. Marking a key lost is for office staff and is written to the audit log (rule 26).
- **Meters, rule 24.** A reading is never lower than the one before it (the function and the table both refuse). The first reading of a meter is its starting point. When a meter is replaced, office staff start again from the new number, with a reason, and that is audited. Only the latest reading of a meter can be deleted, by office staff, and only while it has not been charged.
- **Utility charge.** Office staff turn a reading into **one** `utility` charge on the unit's active lease: what was used × the rate in Settings → Utilities, due 7 days later (a setting). A reading is charged once; if staff void that charge, the reading can be charged again. The rates start at **0, meaning not set** (SPEC §11): nothing is charged until an admin enters them. A unit rented by the bed is not charged from its meter, because the meter is shared; staff decide how to split it.
- **Meter photos, rule 27.** In the private bucket, under the folder of the person who took the photo. Office staff and that person can open it. For a caretaker to open a photo taken by someone else on their property, the project owner runs `supabase/owner-sql/private_file_links.sql` once (one storage policy; a migration here cannot touch the `storage` schema).

### Step 15: move-in and move-out checklists, damage summary, deposit settlement (rules 14, 19 to 22, 49)

- **Screens.** Back office → **Checklists** (office staff see all; a caretaker sees their properties). The lease page has a "Checklists and deposit" card. Finance → **Deposits**. A tenant has **Checklists** under My account.
- **Rule 14.** Activating a lease creates its draft move-in checklist in the same transaction. Its lines are the areas listed in Settings → Checklists (one per line; **empty until the owner fills it**) plus one line for each item of furniture or appliance of the place. If both are empty the checklist has one line, "General condition". Lines can be added by hand.
- **Rule 20.** Each line gets a condition and at least one photo; until then the checklist cannot be completed. A caretaker or office staff complete a move-in checklist. After that nothing on it changes, by any route; the tenant reads it under My account and acknowledges it.
- **Rule 49.** Check-in now opens the move-in checklist of the lease.
- **Rule 21.** A move-out checklist is started from the lease page (or from the move-in checklist, which is where a caretaker finds it). It is a copy of the move-in checklist: each line shows its move-in condition next to its move-out condition. Only a line that got worse can carry a damage amount, and only office staff set it.
- **Rule 22.** Office staff complete the move-out checklist, and that settles the deposit in one transaction: each damage amount is one deduction; then the unpaid charges that are not in the future are paid from what is left, oldest first; damage beyond the deposit becomes **one** `damage` charge. Every step is a `deposit_transactions` row and a ledger line. The charges paid this way show as paid by a payment of method "From the security deposit", with a receipt; that payment is not new money, so its ledger line says no cash moved, and it cannot be refunded.
- **The refund of what remains** is recorded by office staff on Finance → Deposits **after the money has really been handed back** (cash, bank transfer or e-wallet, with a reference). Nothing is marked refunded by itself. Staff record up to the staff refund limit of Settings; an admin records more. A deposit refund through the payment gateway is **not built**: SPEC §11 leaves it for the owner to confirm.
- **Deposit received.** Money applied to the deposit charge of a lease is the deposit held (one `received` row and one ledger line that moves no cash; the cash came in with the payment). A refund that takes money back off the deposit charge lowers it.
- **Rule 19.** A lease is ended only after its move-out checklist is completed. The earlier stand-in ("not before the last day") is gone: the checklist is the gate.
- **Rules 25 and 26.** Completing a checklist sets the condition of the assets on it, with the checklist named in the asset's history. A completed checklist, each deposit deduction and each deposit refund are in the audit log.
- **Photos, rule 27.** Private bucket, under the folder of the person who took them. With the owner's storage policy (`supabase/owner-sql/private_file_links.sql`) a caretaker of the property opens them, and the tenant does once the checklist is completed. Without it, office staff and the uploader only.

### Step 16: maintenance tickets, blocking tickets, costs (rules 10, 12, 19, 25)

- **Screens.** Back office → **Maintenance** (list, open and closed; ticket page). Each unit and bed page in Inventory lists its tickets and has the form to open one. A tenant has **Maintenance tickets** under My account.
- **Who.** Office staff everywhere; a caretaker for assigned properties: open, mark as being worked on, add photos, set the blocking flag, resolve, cancel. A tenant reports a problem for the place of their own active lease, sees their own tickets (never the cost), and can cancel one that nobody has started. A resolved or cancelled ticket is final; more work is a new ticket.
- **Rule 10, blocking.** A blocking ticket on an **available** unit or bed sets it to Maintenance, so it leaves the listings. When the last blocking ticket on it closes (or stops being blocking) it returns to Available. A place that is occupied, on notice or reserved keeps its status. A blocking ticket on a room rented by the bed applies to each of its beds. A place staff set to Maintenance **by hand** stays there when a ticket closes: only a status a ticket caused is undone by a ticket.
- **Rule 19.** A lease that ends while a blocking ticket is open leaves the place under Maintenance, not Available. The same holds for a hold that is cancelled, declined or runs out.
- **Cost.** Entered by office staff only, when resolving or later (a bill that arrives afterwards). Each change of the cost and of the blocking flag is in the audit log. A caretaker's screens do not show the cost.
- **Rule 25.** A ticket can name an item of furniture or an appliance and set its condition, when it is opened (for example Damaged) and when it is resolved (for example Good). The item's history names the ticket.
- **Rule 12.** A unit, bed or item with a ticket in its history cannot be deleted.
- **Photos, rule 27.** Private bucket, as for checklists. With the owner's storage policy the property's caretakers and the tenant who reported the ticket can open them.
- **Messages.** A tenant's new ticket tells the office and the caretakers of that property; resolving or cancelling it tells the tenant.

### Step 17: expenses, operations dashboard, reports with CSV (rules 70, 72 to 74)

- **Screens.** Back office → **Operations** (the first page), **Reports**, and Finance → **Expenses**.
- **Expenses, rule 73.** A date, a property or none (overhead), a kind (repairs, utilities, payroll, taxes, insurance, supplies, other), an amount, an optional note and an optional receipt file (private bucket, folder `expenses`). Recorded by office staff.
- **Rule 72.** Resolving a maintenance ticket with a cost makes exactly one Repairs expense for that ticket, dated the day it was resolved. Changing the cost on the ticket changes that expense; a cost of 0 voids it and a new cost brings the same row back. It is never voided by hand, and there is never a second one. Tickets resolved with a cost before this step got their expense when the migration ran.
- **Rule 74.** The amount, date, kind and property of an expense never change: the **admin** voids it with a reason, and the correct one is entered as a new expense. Only the note and the receipt can be changed. Voids and changes are in the audit log. An expense is never deleted.
- **Payroll cost is HR data.** An expense of kind Payroll is recorded and read only by the admin and by a person whose HR role is `payroll`; the row policy refuses office staff, caretakers, employees and tenants, and the expenses report leaves it out for office staff. It takes no receipt file here, because office staff can open every file in the private bucket.
- **Reports.** Rent roll, collections, arrears aging, deposit liability, occupancy and expenses. Office staff only. Each has a property filter (collections and expenses also a period, by default this month so far), shows totals, and downloads as a CSV file with every row. Money in the file is plain pesos (`1234.50`); a cell that a spreadsheet would run as a formula is made plain text.
  - *Collections* counts confirmed payments by the day they were paid. A charge paid out of a security deposit is not counted: that money was collected when the deposit was paid.
  - *Arrears aging* is what is past its due date today, in columns of 1 to 30, 31 to 60, 61 to 90 and over 90 days.
  - *Occupancy* is how things stand today: occupied places (lease active, including on notice) out of places on offer (not draft, not inactive). Occupancy over a period comes with the daily snapshot of rule 71 in step 22.
- **Rule 70.** Each report is one function in `lib/kpi/reports.ts` asking one database function; the screen and the CSV file both call it. The dashboard is `lib/kpi/operations.ts`.
- **Operations dashboard.** Units and beds by status; arrivals and move-outs this week (today and the next six days); charges due this week and overdue; proofs to review; open and blocking tickets; leases ending within 30 days and holds lapsing within 48 hours. A caretaker sees only their own properties and no money. Nobody's name is on it.

## What is built (phase F: build steps 18 to 21)

HR prepares payroll; it does not compute pay, tax or contributions (SPEC §2). Every HR page and every
staff self-service page is sent with `Cache-Control: private, no-store` and `X-Robots-Tag: noindex`
(`next.config.ts`).

### Before step 18: two gaps closed (`0022`)

- **The cost of a maintenance ticket** was hidden from a caretaker by the screens only. Now nobody reads the `cost_centavos` column from the table (column grants); office staff read costs through `rentals.ticket_costs()`, which gives everyone else no row.
- **Rules 5 and 10.** A place cannot be set to Available by hand while a blocking ticket is open on it. It becomes Available by itself when the last blocking ticket closes.

### Step 18: HR records (rules 53 to 56, 69)

- **Screens.** Back office → **HR** → **Employees** (`/admin/hr/employees`), a record page, and a separate **Private details** page. Staff self-service: **Overview** (my record) and **My documents**.
- **Who sees what, enforced by the database:**

  | | hr | payroll | supervisor | the employee | office staff, caretaker, tenant |
  |---|---|---|---|---|---|
  | Employee records | all, and changes them | all, read only | their own team, read only | their own | nothing |
  | Private details (rule 55) | reads and changes | reads | nothing | nothing | nothing |
  | Pay (rule 56) | nothing | reads, adds rows | nothing | nothing | nothing |
  | Documents | all | nothing | nothing | their own, when HR shared them | nothing |

  The admin holds every HR role. An HR role is independent of the main role: an HR officer does not have to be office staff.
- **Rule 53.** An employee record needs no login. **Rule 54.** HR links a login by the email address the person signed up with; a role of Tenant becomes Employee, any other role stays. Removing the link puts Employee back to Tenant. Setting where a person works gives no access to that property: caretaker access is `property_staff` only, and the form says so.
- **Rule 55.** `employee_private` (birth date, home address, personal contact, SSS, PhilHealth, Pag-IBIG, TIN, bank details) has no policy and no table privilege for any signed-in role. It is read one person at a time through `read_employee_private()` and changed through `save_employee_private()`. It is never in a list, a notification, an address or a log.
- **Rule 56.** Pay is a row with a start date, a kind (per month, per day, per hour) and an amount. A raise is a new row. A trigger refuses every update and delete, on every connection.
- **Rule 69.** Opening the private details page, changing a private detail, and adding a pay row each write one `audit_log` row: who, when, for which employee. The audit row holds **no value**: a change lists the names of the fields that changed, and a pay row says from which date, never how much.
- **Documents** are files in a bucket of their own, `rentals-hr`, because office staff can open every file in `rentals-private`. The bucket and its three policies are made by `supabase/owner-sql/hr_documents_bucket.sql`, which the project owner runs once. Until then an upload fails and the screen says so.

### Step 19: shifts, schedules, attendance, corrections, overtime (rules 57 to 62)

- **Screens.** HR: **Shifts and settings**, **Schedules**, **Holidays**, **Attendance**, **Corrections and overtime**. Staff self-service: **Clock in and out**, **My schedule**, **My attendance**, **Overtime**.
- **Rule 57.** A shift has a start, an end and a break. A schedule gives one employee one shift on one date, and keeps a copy of the shift's times, so changing a shift later does not rewrite days already scheduled. A date with no schedule is a day off. An end time that is not after the start means the next day.
- **Rule 58.** HR types the holidays (regular or special). None ships with the product.
- **Rule 59.** Clocking records the server's time; the browser sends none. One open attendance per employee and one attendance per date, both enforced by unique indexes. The location is kept only when the setting is on and the browser gives one; clocking never needs it.
- **Rule 60.** The clocked times are never changed. A correction asks for other times; once approved by the supervisor or HR, those count, and the clocked ones stay beside them. Nobody but the admin decides their own. Each approval writes an audit row that names the employee and the date, not the times.
- **Rule 61.** Late, undertime and absence are computed by `attendance_summary()` from the schedule and the attendance; no column stores them and no screen takes them.

  | | How it is computed |
  |---|---|
  | Late | Whole minutes from shift start to time in; nothing when within the grace time, the full count when past it; never more than the scheduled minutes |
  | Undertime | Whole minutes from time out to shift end, when out early; never more than the scheduled minutes left after late |
  | Worked (regular) | Scheduled minutes, less late, less undertime. The break is always taken off. Nothing without both a time in and a time out |
  | Absent | A scheduled date before today with no time in |
  | Extra time | Minutes worked after the shift end; on a day off, the whole time from in to out. Time before the shift start does not count |

  Worked by hand: shift 08:00 to 17:00 with a 60 minute break is 480 scheduled minutes. In 08:17, out 17:45, no grace: late 17, worked 463, extra 45.
- **Rule 62.** Overtime counts only with an approved request, and then for the smaller of what was approved and the extra time actually worked. The kind (ordinary, rest day, regular holiday, special day) is marked from the schedule and the holiday list for payroll to price.
- **Settings** (HR → Shifts and settings): grace time `late_grace_minutes` (default 0) and `record_location` (default on).
- **Reminders.** Scheduled job `send_hr_reminders` tells each person who can decide a waiting correction or overtime request, once, with no name, date or reason in the message.

### Step 20: leave types, balances, requests, ledger (rules 63 to 65)

- **Screens.** HR → **Leave** (requests to decide, approved leave ahead, balances, opening a year, manual entries, leave types). Staff self-service → **My leave** (balances, asking, withdrawing).
- **Rule 63.** A leave type has a yearly allowance in whole days, is paid or unpaid, and carries over or does not. HR enters the types; none ships with the product.
- **Rule 64.** A request names a type and a first and last day inside one calendar year. It costs the days the employee is **scheduled to work** inside that range; those dates are copied onto the request when it is filed. The supervisor of that employee or HR decides; nobody but the admin decides their own. A request that overlaps the employee's waiting or approved leave is refused, and so is a paid request for more days than the balance, both when it is filed and again when it is approved. An unpaid type is not held to a balance.
- **Rule 65.** `leave_balances` is written only by a trigger on `leave_ledger`; a direct write is refused on every connection, and ledger rows cannot be changed or deleted. The four kinds of row:

  | Row | Written by |
  |---|---|
  | `grant` | Opening a year (the yearly allowance, once per employee, type and year), or HR adding days by hand with a note |
  | `carry_over` | Opening a year, for a type that carries over, when something was left of the year before; once |
  | `use` | Approving a request |
  | `reversal` | Cancelling an approved leave (its days come back), or HR taking days away by hand with a note |

  Worked by hand: 10 days a year that carry over, 4 left from last year: the new year opens at 14. A leave from a Monday to the next Monday for someone who works Monday to Friday is 6 days: 8 left.
- **Attendance.** A date of an approved leave shows as on leave, paid or unpaid, and is not an absence.
- **Reminders.** `send_hr_reminders` now also covers waiting leave requests.

### Step 21: pay periods, locking, payroll-ready export (rules 66 to 69)

This site prepares payroll **inputs**. It does not compute pay, tax or government contributions (SPEC §2), so it holds no pay formula and no statutory table.

- **Screens.** HR → **Pay periods** (list, one period: review, lock, adjustments, download) and **Payroll cost**.
- **Rule 66.** A pay period has a first day, a last day (at most 62 days) and a status: open, in review, locked. A trigger refuses an overlap on every connection. HR or payroll makes a period and moves it between open and review; **payroll or the admin** locks it.
- **Rule 67.** A period is locked from review, after its last day, when no correction, overtime or leave request inside it is still waiting and nobody is still clocked in. From then on a trigger refuses every insert, update and delete on `attendance`, `attendance_corrections`, `overtime_requests`, `leave_requests`, `schedules` and `holidays` for its dates, on every connection, and the period itself cannot be reopened. A correction to a locked date is an **adjustment**: employee, date, which figure, by how much, why. It is kept in the earliest open period after that date and goes out with that period's export, without changing the computed figures of either period.
- **Rule 68.** Locking writes `payroll_inputs`, one row per employee, never changed afterwards:

  | Column | What it is |
  |---|---|
  | Days worked | Days with both a time in and a time out |
  | Regular minutes (and hours to two places) | The sum of each day's regular minutes (step 19) |
  | Late, undertime minutes; absences | Summed and counted from the same days |
  | Overtime minutes: ordinary day, rest day, regular holiday, special day | Approved overtime actually worked, by the kind of day |
  | Paid and unpaid leave days | Dates of approved leave |
  | Regular holiday and special day minutes | Regular minutes worked on a listed holiday |
  | Pay type, rate, in force since | The pay row (rule 56) with the latest start date on or before the last day of the period; empty when none was entered |
  | Adjustments for earlier periods | Those entered in this period |

  It downloads as a CSV from the period page. There is no column for gross pay, net pay, tax or any contribution.
- **Rule 69.** Locking and each download write one `audit_log` row naming the period and who did it, with no figure and no rate.
- **Who sees what, enforced by the database.** `payroll_inputs` and the export: payroll and the admin only (not HR, not a supervisor, not the employee). Adjustments and the review figures (which carry no pay): HR, payroll, the admin. The list of periods: anyone with an HR role or an employee record.
- **Payroll cost** (rule 73). A payroll officer who is not office staff now has a screen to record and read expenses of category `payroll`: HR → Payroll cost. The amount is typed from the company's own payroll.
- **Reminders.** `send_hr_reminders` also tells HR, payroll and the admins, once, when a pay period has ended and is still open.

## What is built (phase G: build steps 22 and 23)

### Step 22: KPI functions, occupancy snapshot, definitions, targets (rules 70, 71, 75, 76, 78, 81)

- **Screens.** Back office → **KPI**: this month's figures for the KPIs of your role, **Definitions** (how each is worked out) and, for the admin, **Targets**. The operations dashboard has a "this month so far" card (occupancy rate, rent billed, rent collected, collection rate) read from the same functions. The occupancy report now covers a period, and the collections report has an "Of which rent" column.
- **Rule 70.** Each of the 22 KPIs is one database function (`rentals.kpi_<key>`) asked by one function in `lib/kpi/kpis.ts`. People reach them through `rentals.kpi_values()`, which checks the role; the scheduled route through `rentals.kpi_compute()`. The reports read the same rows (`occupancy_summary`, `collections_rows`), so a report and a KPI cannot disagree.
- **Rule 71.** The scheduled job `write_occupancy_snapshot` writes one `occupancy_daily` row per unit rented whole and per bed for the Manila day. The table is never edited. A run that was missed is filled in from the status log the next time (31 days back at most). Until today's row exists, today is read from the live statuses.
- **Rule 75, how each is defined.** Kept in the table `kpi_definitions` and shown on the Definitions screen. In short: a place is on offer when it is not a draft or inactive, and occupied when its status is occupied or notice. Rent billed is the rent due in the period; rent collected is money received in the period that went to rent; the collection rate is one over the other. Arrears, deposit liability, open blocking tickets and headcount are figures as of the last day of the period (today, if it has not ended). Net operating income is rent collected less every expense.
- **Rule 76.** A target is a KPI, a property or all of them, a value and the month it starts. `kpi_targets` is append-only: a changed target is a new row. Targets start empty. Only the admin sets one, and each is written to `audit_log` (rule 78).
- **Rule 81, enforced by the database.** Money KPIs: office staff and the admin. HR KPIs: hr, payroll and the admin. Two narrower cases follow from step 17, where payroll cost is readable only by the admin and the payroll officer: **net operating income** is for the admin (and office staff who are also the payroll officer), because beside the other expenses it would give payroll cost away; the **payroll cost ratio** is for payroll and the admin, not hr. Office staff get expenses by category without the payroll category.

### Step 23: KPI dashboards, annotations, alerts, weekly email (rules 77 to 81)

- **Screens.** Back office → KPI: **Overview**, **Occupancy**, **Revenue and collections**, **Expenses and NOI**, **Leads funnel**, **Maintenance**, **HR**, **Alerts**, and for the admin **Settings and notes**. Each dashboard has the same filter (month, quarter or year; which one; property) and shows every figure with its target, the period before and the same period last year, what it was made of, and a month-by-month chart drawn with plain bars (no chart library, no script). A page shows only the KPIs of your role; the database refuses the others.
- **Rule 77.** One page load asks the database once, with the whole list of figures (`lib/kpi/dashboard.ts`), and every figure still comes from its one KPI function.
- **Rule 78.** `kpi_settings` holds the alert levels (they start empty) and whether the weekly summary is on (it starts on). Only the admin changes them, through functions that write `audit_log`.
- **Rule 79.** The scheduled job `check_kpi_alerts` compares each KPI that has an alert level with it and writes a `kpi_alerts` row, at most one per KPI per month. A monthly total is judged on the last completed month; a figure on one day (arrears, deposits held, open blocking tickets, headcount) as it stands today. The admins get one message per alert. A message about a KPI that involves payroll cost gives no figure.
- **Rule 80.** The admin pins a dated note (`chart_annotations`), for all properties or one. It shows under every chart that covers its date. Adding and removing are in the audit log.
- **Rule 81.** The scheduled job `email_weekly_summary` runs every day and acts on Monday (Manila): last week's occupancy, rent billed and collected, collection rate, arrears and open blocking tickets go to the admins, once. With no email provider set it is an in-app message only and is marked as not emailed.

## What is built (phase H: build step 24, hardening)

- **Policies, every table.** `tests/db/policies-every-table.test.ts` walks all 65 tables. For a visitor and each of the eight kinds of login it runs the direct insert, update and delete for real: 52 tables refuse all of them, and the 13 that can be written directly refuse everyone who is not office staff (or, for favorites, notifications and profiles, not the owner of the row). It pins the grants, the six tables a visitor may read and the twenty functions a visitor may run, and names the test file that proves each table's rows per role. A table added later fails this test until it is listed.
- **Rate limit on sign-in (SPEC §7).** After 10 wrong passwords for one email address in 15 minutes, or 30 from one network address, the form stops asking the sign-in provider and says to wait or reset the password. Only hashes are kept (`sign_in_attempts`), for a day, and only the server's own connection reaches them. It needs `DATABASE_URL`; without it the provider's own limit is what remains. Inquiry, booking and proof upload already had their limits (steps 7, 13, 11).
- **Privacy notice.** `/privacy` shows the operator's own text, entered by the admin under Settings → Business details → *Privacy notice*, and a plain description of what the system keeps and who sees it. Until the text is entered the page says it has not been supplied. Every page's footer links to it; every form that takes personal details (create account, ask, book a viewing, apply, book online) has the consent box.
- **404.** A listing address whose id is not an id is a real 404. A well-formed id that is not listed today still gets its "not listed right now" page with HTTP 200, because the place may be listed again; search engines are told not to keep it. (The page streams, so the status cannot change once the lookup has run.)
- **Headers.** Every page: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: geolocation=(self), microphone=()`.
- **Demo data.** `scripts/dev-only-seed.sql` (local databases only; it refuses a hosted one) now also adds viewing times, a cancellation policy, assets, a shift, two leave types and a holiday, all marked "(sample)". It makes up no person: tenants, leases, payments, expenses and employees need a login.
- **Deployment check.** `tests/config.test.ts` reads the files a deployment uses: every environment variable the code reads is in `.env.example`, the build applies migrations first, no secret is in the repository, no analytics or UI-kit package is installed, the headers above are set. Nothing is deployed by the tests.
- **Browser checks.** `e2e/` (see `e2e/README.md`): the visitor's side at 360 px, with axe.

### The acceptance list (SPEC §10) and where each item is proved

| Item | Where |
|---|---|
| Rules: a test per numbered rule | every rule from 1 to 81 is named in a test title or comment under `tests/` |
| Policies: every table, per role | each module's `tests/db/*.test.ts`, and `policies-every-table.test.ts` over all of them |
| Money, with hand-worked figures | `tests/db/leasing.test.ts` (proration), `billing.test.ts` (oldest first, late fee once), `orders.test.ts` (refund never above paid), `online-booking.test.ts` (holding fee credited once) |
| Idempotency | `orders.test.ts`, `online-booking.test.ts`, `tests/payments/webhook.test.ts` (same webhook three times); `acceptance.test.ts` (all eleven scheduled jobs run twice: no row added, changed or removed) |
| Concurrency | `online-booking.test.ts` (two checkouts for one bed, one succeeds; backed by the unique index of rule 7) |
| Story 1, visitor to lease | `acceptance.test.ts`, through the rule functions |
| Story 2, online booking to check-in | `online-booking.test.ts`, `checklists-deposits.test.ts` |
| Story 3, rent online and by proof, late fee once | `orders.test.ts`, `proofs.test.ts`, `billing.test.ts` |
| Story 4, unpaid reservation expires | `online-booking.test.ts` (rules 29 and 43) |
| Story 5, notice to refund | `leasing.test.ts`, `checklists-deposits.test.ts` |
| Story 6, caretaker of another property | `property-staff.test.ts`, `inventory.test.ts`, `assets-keys-meters.test.ts`, `maintenance.test.ts`, `tests/auth/access.test.ts` |
| Story 7, the HR month | `hr-attendance.test.ts`, `hr-leave.test.ts`, `hr-pay-periods.test.ts`, `tests/hr/payroll-export.test.ts` |
| Story 8, the same figures on three screens | `kpi-core.test.ts` (the report and the KPI read the same rows; the dashboard card calls the same KPI functions) |

The eight stories were **not** run in a browser: that needs a sign-in service the tests may write to, and there is none (see `docs/BUILD-NOTES.md`). They are proved through the database functions the screens call.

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
| `0013_leasing.sql` | `tenants`, the rest of `leases` (rule 17 guard), `charges` (rule 16 guard), `lease_requests`, `rent_schedule()`, approval that drafts a lease, `activate_lease()`, `record_notice()`, `end_lease()`, request functions, four leasing settings, policies |
| `0014_billing.sql` | `payments`, `payment_allocations`, `receipts`, `ledger_entries`, recording and confirming payments, charge status, voids, late fees, reminders, policies |
| `0015_payment_proofs.sql` | proof of payment: `submit_payment_proof()`, `approve_payment_proof()`, `reject_payment_proof()` |
| `0016_orders_gateway.sql` | `orders`, `order_items`, `refunds`, `webhook_events`, checkout, expiry, `order_mark_paid()`, `webhook_record()`, refund functions, policies |
| `0017_online_booking.sql` | `cancellation_policies`, booking code and snapshots on `reservations`, `start_booking()`, refunds on ending a booking, holding-fee credit in `activate_lease()`, `check_in_lookup()`, `check_in()`, policies |
| `0018_assets_keys_meters.sql` | `assets`, `asset_condition_log`, `key_log`, `meter_readings`, `record_key()`, `record_meter_reading()`, `charge_meter_reading()`, the key check in `end_lease()`, utility settings, policies |
| `0019_checklists_deposits.sql` | `inspections`, `inspection_items`, `deposit_transactions`, the move-in checklist on activation, checklist functions, `deposit_settle()`, `refund_deposit()`, payment method `deposit`, the checklist gate in `end_lease()`, check-in opens the checklist, policies |
| `0020_maintenance.sql` | `maintenance_tickets`, ticket functions, blocking tickets and status (rule 10), `leases_sync_status()` and `reservations_sync_status()` replaced for rule 19, `my_tickets()`, policies |
| `0021_expenses_reports.sql` | `expenses`, `record_expense()`, `edit_expense()`, `void_expense()`, the ticket cost trigger (rule 72), the six `report_*()` functions, `operations_dashboard()`, policies |
| `0022_ticket_cost_and_blocked_status.sql` | column grants that keep a ticket's cost from everyone but `ticket_costs()` (office staff); `set_status()` refuses Available while a blocking ticket is open |
| `0023_hr_records.sql` | `employees`, `employee_private`, `compensation`, `employee_documents`, the HR role helpers, employee, login-link, private-detail, pay and document functions, policies |
| `0024_hr_attendance.sql` | `hr_settings`, `shifts`, `schedules`, `holidays`, `attendance`, `attendance_corrections`, `overtime_requests`, the clock, correction and overtime functions, `attendance_summary()`, policies |
| `0025_hr_leave.sql` | `leave_types`, `leave_requests`, `leave_ledger`, `leave_balances`, the ledger trigger that alone moves a balance, leave functions, `attendance_days()` replaced to mark leave, policies |
| `0026_hr_pay_periods.sql` | `pay_periods` with the overlap guard, `payroll_adjustments`, `payroll_inputs`, the freeze trigger on attendance, corrections, overtime, leave, schedules and holidays, review, lock and export functions, policies |
| `0027_kpi_core.sql` | `occupancy_daily` (append-only) and `write_occupancy_snapshot()`, `kpi_definitions` with the 22 KPIs, `kpi_targets` (append-only) and `set_kpi_target()`, one `kpi_<key>()` function per KPI, `kpi_compute()`, `kpi_values()`, `report_occupancy_period()`, `report_collections_detail()`, policies |
| `0028_kpi_dashboards.sql` | `kpi_settings` with `set_kpi_alert_level()` and `set_kpi_weekly_summary()`, `kpi_alerts` (append-only) and `check_kpi_alerts()`, `chart_annotations` with `add_chart_annotation()` and `remove_chart_annotation()`, policies |
| `0029_hardening.sql` | `sign_in_attempts` with `sign_in_blocked()`, `sign_in_failed()`, `sign_in_succeeded()` (server connection only); the setting `business_privacy_notice` |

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
`storage`, `cron`, `db`, `supabase`, `inventory`, `listings`, `expenses`, `kpi`, `hr`) · `proxy.ts` session refresh and route protection ·
`supabase/migrations/` schema and policies · `tests/` unit and policy tests.

## Deployment

Vercel, region `sin1` (`vercel.json`). The scheduled route runs once a day at 18:00 UTC (02:00 in
Manila); it is written to be correct at any frequency. Migrations are applied to the hosted project by
the operator, in file-name order.
