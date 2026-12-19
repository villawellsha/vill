# SPEC.md — Triple R Rentals

Version: 2.0 | Companion: `spec-00-master.md` v1.0 (the module map)

This is the build spec for one web application that runs a small rental business: houses, commercial spaces and beds. It holds the decisions, the data model, the rules (numbered 1 to 81), the screens, the build order and the acceptance checks. The module map points into this file by section and rule number. If the two disagree, this file wins.

**How this version was written.** The module map was supplied without this file. Sections, rule numbers and build steps here were written to match every reference in the map. Anything the map does not settle is a default chosen by the builder and is listed in §12.1 as "Owner to confirm". No business fact (prices, fees, addresses, staff, policies) is assumed: each is a setting the owner fills in.

---

## 1. What we are building

One operator rents out three kinds of space:

- **Houses and apartments**, rented whole, usually on a lease of several months.
- **Commercial spaces**, rented whole, usually on a longer lease.
- **Beds** inside shared units (bedspace), each bed rented on its own.

The application has four surfaces:

| Surface | Path | For |
|---|---|---|
| Public site | `/` | Visitors: search, listing pages, inquiry, viewing, booking |
| Tenant portal | `/account` | Tenants: application, lease, charges, payments, tickets, requests |
| Back office | `/admin` | Staff, caretakers, admin: everything operational |
| Staff self-service and HR | `/staff`, `/admin/hr` | Employees and HR roles |

It is usable as a rental platform at the end of build step 17. HR (steps 18 to 21) and KPI dashboards (steps 22 to 23) add to it without changing what came before.

---

## 2. Decisions already made

| Topic | Decision |
|---|---|
| Shape | One Next.js application, one database, one deployment. Modules are folders, not services. |
| Framework | Next.js (App Router), TypeScript strict, Tailwind, hand-written components. Read the Next.js docs shipped in `node_modules/next/dist/docs/` before writing code. |
| Database | Postgres on Supabase, project `wellsha-suite`, in its own schema `rentals`. No table of this app lives in another schema and it reads no other schema. |
| Auth | Supabase Auth, email and password, with email confirmation. Staff accounts are created by an admin. |
| Permissions | Row Level Security on every table. Screens hide what a role cannot do, but the database is what refuses it. |
| Files | Supabase Storage. One public bucket for unit photos. Private buckets for everything else, read through signed links that last 10 minutes. |
| Hosting | Vercel, region `sin1`. Code in `villawellsha/vill`, branch `app/rentals`, its own Vercel project. |
| Money | Philippine pesos, stored as whole centavos in `bigint`. Never floating point. |
| Time | Stored in UTC. Shown and reasoned about in `Asia/Manila`. "Today" always means the Manila date. |
| Online payment | One payment gateway behind an interface (`lib/payments/gateway.ts`), so the provider can be swapped. Default provider: PayMongo (cards, GCash, Maya). |
| Offline payment | Cash, bank transfer or e-wallet sent directly, recorded by staff or uploaded by the tenant as a proof for staff to approve. |
| Email | One transactional email provider behind `notify()`. Default: Resend. No SMS in the MVP. |
| Scheduled work | One route, `/api/cron`, called once an hour, protected by a secret. Every job in it is safe to run twice. |
| Payroll | This system prepares payroll inputs. It does not compute pay, tax or government contributions. |
| Expenses | Typed in by staff, except repair costs, which come from resolved tickets (rule 72). Payroll cost is computed outside this system and typed in as one `payroll` expense per pay period, so NOI and payroll cost ratio are correct. |
| Language | English interface. Plain words. No jargon on tenant screens. |
| Tracking | No analytics or advertising scripts. |

---

## 3. Scope

### 3.1 In the MVP

Everything in modules M0 to M10 of the module map, delivered in the 24 build steps of §9.

### 3.2 Not in the MVP

- More than one operator (no multi-company accounts).
- Owner portal and owner payouts. `owners` records who owns a property, for reports only.
- Payroll computation, payslips, tax and government remittance files.
- Biometric devices. Attendance is by web clock-in.
- SMS, chat, and messaging inside the app.
- Electronic signature. A signed contract is uploaded as a file.
- Dynamic pricing, promo codes, and channel sync with other listing sites.
- A native mobile app. The site is mobile-first.
- Accounting beyond the ledger of §5.5: no general ledger, no tax invoices.

---

## 4. Roles and permissions

`profiles.role` is one of five values. `profiles.hr_role` is a second, independent value for HR.

| Role | Who | Can |
|---|---|---|
| `tenant` | Default for every new login | See and change only their own applications, reservations, leases, charges, payments, tickets and requests |
| `employee` | A login linked to an employee record (rule 54) | Everything a tenant can, plus `/staff` self-service for their own HR records |
| `caretaker` | Assigned to properties through `property_staff` | For assigned properties only: units, beds, assets, keys, meters, checklists, tickets, check-in. No money screens, no tenant IDs, no HR |
| `staff` | Office staff | All rental operations on all properties: inventory, leads, bookings, leases, payments, refunds up to the staff limit, reports |
| `admin` | The operator | Everything, plus settings, users, roles, refunds over the limit, voids, expenses, KPI targets |

| `hr_role` | Can |
|---|---|
| `none` | Nothing in `/admin/hr` |
| `supervisor` | Approve attendance corrections, overtime and leave for employees who report to them |
| `hr` | All employee records including private fields, schedules, leave, attendance |
| `payroll` | Compensation, pay periods, locking, payroll-ready export |

Rules for all roles:

- A person holds exactly one `role`. `admin` implies every `hr_role`.
- Caretaker access is decided only by `property_staff`. Nothing else grants or removes it.
- Policies are written per table. A table with no policy for a role returns nothing to that role.
- Server code that must cross these lines (webhooks, the scheduled route) uses the service key, never the user's session, and never runs in the browser.

---

## 5. Data model and rules

### 5.1 Conventions

- Every table has `id uuid`, `created_at`, `updated_at`. Tables that people edit also have `created_by`, `updated_by`.
- Status columns are text with a check constraint listing the allowed values.
- "Never edited" means the table has no update or delete policy for any role, and a trigger refuses both.
- Money columns end in `_centavos`.
- Platform tables (M0): `profiles`, `settings`, `notifications`, `audit_log`, `property_staff`.

### 5.2 Inventory (M1)

**Tables**

| Table | Key fields |
|---|---|
| `owners` | name, contact, notes |
| `properties` | owner, name, kind (`residential`, `commercial`, `mixed`), address, area, map point, house rules |
| `units` | property, code, name, type (`house`, `apartment`, `room`, `commercial`), `rent_mode` (`whole`, `by_bed`), floor area, capacity, monthly rent, deposit months, advance months, holding fee, `bookable_online`, `status`, `available_from`, `published` |
| `beds` | unit, code, label, monthly rent, deposit months, advance months, holding fee, `bookable_online`, `status`, `available_from`, `published` |
| `unit_media` | unit or bed, file, caption, sort order, cover flag |
| `status_log` | unit or bed, old status, new status, source, reason, actor, time |
| `assets` | unit or bed, name, category, serial, condition, purchase date and cost |
| `key_log` | unit or bed, key label, action (`issued`, `returned`, `lost`, `replaced`), to whom, actor, time |
| `meter_readings` | unit, meter type (`electric`, `water`), reading, read date, photo, previous reading, rate, charge link |

**Rules**

1. Everything that can be rented is a unit or a bed. A unit with `rent_mode = whole` is rented itself. A unit with `rent_mode = by_bed` is never leased; only its beds are.
2. A unit or bed has exactly one status: `draft`, `available`, `reserved`, `occupied`, `notice`, `maintenance`, `inactive`.
3. `occupied` is set only by an active lease and `reserved` only by a reservation. No screen and no role sets either by hand.
4. The public site shows a unit or bed only when it is `published` and its status is `available`, or `notice` with an `available_from` date. A status change shows or hides the listing within 60 seconds.
5. Staff may set `draft`, `available`, `maintenance` and `inactive` by hand, with a reason, and only when there is no active lease and no live hold on it.
6. The status of a `by_bed` unit is never stored by hand. It is derived: `occupied` when every bed is occupied, `available` when at least one bed is available, otherwise the least-available state of its beds.
7. A unit or bed has at most one active lease and at most one live hold at a time. This is enforced by partial unique indexes in the database, not only by code.
8. When a reservation expires, is declined or is cancelled, the unit or bed returns to `available` in the same transaction.
9. Every status change writes one `status_log` row with the old status, the new status, what caused it and who did it.
10. A ticket marked blocking on a vacant unit or bed sets it to `maintenance`. When the last blocking ticket on it closes, it returns to `available`. A blocking ticket on an occupied unit does not change its status.
11. Rent, deposit months, advance months and holding fee are set on the unit or bed. Changing them affects new leases and bookings only, never an existing one.
12. A unit or bed with any history (lease, reservation, charge, ticket) cannot be deleted, only set `inactive`. It cannot be published without at least one photo, a monthly rent and a description.

### 5.3 Applications and leasing (M4, M5)

**Tables**

| Table | Key fields |
|---|---|
| `applications` | applicant profile, unit or bed, desired move-in date, occupants, employer or business, ID file, status (`submitted`, `under_review`, `approved`, `declined`, `withdrawn`), decision note |
| `tenants` | profile, legal name, mobile, emergency contact, ID file, notes |
| `leases` | tenant, unit or bed, start date, end date, monthly rent, due day, deposit, advance, status (`draft`, `active`, `ended`, `cancelled`), contract file, notice date |
| `charges` | lease, type (`rent`, `deposit`, `advance`, `utility`, `late_fee`, `damage`, `other`), period, amount, due date, status (`unpaid`, `partial`, `paid`, `void`), source link |
| `lease_requests` | lease, type (`extension`, `early_move_out`), requested date, reason, status (`pending`, `approved`, `declined`), decision note |

**Rules**

13. A person has at most one open application per unit or bed. Approving an application creates the `tenants` row if needed and one draft lease prefilled from the unit or bed. Declining it releases any hold (rule 8).
14. Activating a lease, in one transaction: sets the unit or bed `occupied`; marks the reservation `converted`; creates the deposit, advance and rent charges; creates a draft move-in checklist; marks the linked inquiry `won`. Activation is refused if another active lease exists on the same unit or bed.
15. Rent charges are created one per month for the whole lease term, due on the lease's due day. A first or last partial month is charged by the day (monthly rent divided by the days in that month, times the days occupied), rounded to the centavo.
16. A charge's status is never set by hand. It is recomputed from its payments and refunds every time one of them changes: nothing paid is `unpaid`, part paid is `partial`, fully paid is `paid`.
17. After activation, a lease's rent, dates and unit do not change in place. A change is a `lease_requests` row or a new lease.
18. Recording notice to vacate sets the lease's notice date and end date, sets the unit or bed to `notice` with `available_from` the day after the end date, and voids rent charges for periods after the end date.
19. A lease can be ended only after its move-out checklist is completed. Ending it voids all future unpaid charges and sets the unit or bed to `available`, or to `maintenance` if a blocking ticket is open.

### 5.4 Condition, deposits, keys, meters (M7, M1)

**Tables**

| Table | Key fields |
|---|---|
| `inspections` | lease, kind (`move_in`, `move_out`), status (`draft`, `completed`), done by, tenant acknowledged at |
| `inspection_items` | inspection, area or asset, condition (`good`, `fair`, `damaged`, `missing`), note, photos, damage amount |
| `deposit_transactions` | lease, type (`received`, `deduction`, `refund`), amount, reason, inspection item link |

**Rules**

20. A move-in checklist lists every area and asset of the unit or bed. Each item gets a condition and at least one photo. It is completed by a caretaker or staff and acknowledged by the tenant. A completed checklist cannot be edited.
21. A move-out checklist starts as a copy of the move-in checklist, so each item shows its move-in condition next to its move-out condition. Items that got worse can carry a damage amount.
22. Completing a move-out checklist produces a damage summary. Each damage amount becomes one deposit deduction. Unpaid charges on the lease are deducted next. What remains of the deposit is refunded to the tenant, and every step writes a `deposit_transactions` row and a ledger entry (rule 41). If deductions exceed the deposit, the difference becomes one `damage` charge.
23. Every key handed out, returned, lost or replaced is one `key_log` row. A lease cannot be ended while a key issued under it is still out, unless staff mark it lost.
24. A meter reading must not be lower than the previous one. Staff can turn a reading into one `utility` charge on the active lease: (reading minus previous reading) times the rate in settings. A reading can be charged once.
25. An asset's condition is changed only through a checklist or a ticket, so the history shows why it changed.
26. These actions are written to `audit_log`: a status set by hand, a change to rent or fees, a completed checklist, a deposit deduction or refund, a key marked lost, a deleted photo.
27. Tenant IDs, proofs of payment, contracts, checklist photos and meter photos are in private buckets. They are shown through signed links and never through a public address.

### 5.5 Commerce (M6)

**Tables**

| Table | Key fields |
|---|---|
| `orders` | payer profile, purpose (`charges`, `holding_fee`), total, status (`pending`, `paid`, `expired`, `cancelled`, `refunded`), expires at, gateway reference |
| `order_items` | order, charge or reservation, description, amount |
| `payments` | order or charge, method (`gateway`, `cash`, `bank`, `ewallet`), amount, status (`pending_review`, `confirmed`, `rejected`), proof file, gateway payment id, received by, received at |
| `refunds` | payment, amount, reason, status (`pending`, `succeeded`, `failed`), gateway refund id, approved by |
| `receipts` | payment, number, issued at, issued to, lines snapshot |
| `webhook_events` | provider, event id (unique), type, payload, received at, processed at, result |
| `ledger_entries` | time, type, amount, direction, lease, tenant, payment or refund or deposit link, note |

**Rules**

28. Every amount is computed on the server from `charges` and `settings`. The browser sends which charges or which unit it is paying for, never an amount.
29. An order is a fixed list of things being paid by one person. It expires after the number of minutes in settings if unpaid. An expired order cannot be paid.
30. Online payments go through the gateway. Offline payments are entered by staff, or uploaded by the tenant as a proof that stays `pending_review` until staff approve or reject it.
31. A payment is counted exactly once. Each webhook event id is stored in `webhook_events` under a unique constraint, and an event seen before is acknowledged and ignored.
32. A webhook is accepted only if its signature is valid. The page the tenant returns to after paying never marks anything paid; only the webhook or a staff action does.
33. Approving a proof confirms the payment. Rejecting it needs a reason, tells the tenant, and leaves the charge unpaid.
34. When a reservation with a paid holding fee expires, is declined or is cancelled, the refund due under its cancellation policy (rule 47) is created automatically. A staff decline is always a full refund.
35. When a lease is activated from a reservation, the holding fee is credited to the first rent charge as a payment, so the tenant never pays it twice.
36. When a refund succeeds: the charge's status is recomputed, a ledger entry is written, and the order is marked `refunded` once nothing of it remains paid. A refund can never exceed what was paid.
37. A payment that covers several charges is applied oldest due date first. A partial payment is allowed on charges, never on a holding fee.
38. Every confirmed payment gets one receipt with the next number in a single sequence. A receipt is never edited or deleted; a mistake is corrected by a refund or a void and a new receipt.
39. A rent charge still unpaid after its due date plus the grace days in settings gets exactly one `late_fee` charge, computed from settings. It is never added twice for the same rent charge.
40. Reminders are sent a set number of days before the due date, on the due date, and after it, each once per charge.
41. Every movement of money writes one `ledger_entries` row: payment, refund, deposit received, deposit deduction, deposit refund, void. The ledger is append-only.

Staff may refund up to the limit in settings. A larger refund, and any void of a paid charge, needs an admin.

### 5.6 Booking, leads and viewings (M4, M3)

**Tables**

| Table | Key fields |
|---|---|
| `reservations` | unit or bed, applicant, application, source (`staff`, `online`), status (`pending_payment`, `active`, `converted`, `expired`, `cancelled`, `declined`), hold until, booking code, fee, policy snapshot, checked in at |
| `booking_events` | reservation, event, actor, time, note |
| `cancellation_policies` | name, refund percent by days before move-in, active flag |
| `inquiries` | name, mobile, email, unit or bed, message, source, status (`new`, `contacted`, `viewing`, `applied`, `won`, `lost`), assigned to, lost reason |
| `viewing_slots` | property, start, end, capacity, staff |
| `viewings` | inquiry, slot, status (`booked`, `done`, `no_show`, `cancelled`), note |
| `favorites` | profile, unit or bed |

**Rules**

42. A unit or bed can be booked online only when it is `available`, `published`, marked `bookable_online`, and has a holding fee greater than zero. Otherwise the visitor applies instead, with no payment.
43. Starting checkout creates a `pending_payment` reservation and sets the unit or bed `reserved` at once, so two people cannot pay for the same place. If payment is not confirmed within the order's lifetime, the reservation expires (rule 8).
44. The listing page shows a move-in cost breakdown: holding fee, deposit, advance, first rent. The amount charged at checkout equals the amount shown. The breakdown is saved on the reservation as it was shown.
45. When the holding fee is confirmed, the reservation becomes `active`, a booking code is issued, and the hold runs for the number of days in settings.
46. A booking code is unique, short, and contains no characters that are easily confused. It identifies the booking at check-in and on every message about it.
47. Each reservation keeps a snapshot of the cancellation policy in force when it was made. Later changes to the policy do not affect it.
48. Staff may decline an application or reservation with a reason. The tenant is told and refunded in full (rule 34).
49. A caretaker or staff member checks a tenant in by booking code. This sets `checked_in_at` and opens the move-in checklist. Check-in is refused until the lease is active and the charges due at move-in are paid.
50. An active reservation not converted to a lease by its `hold until` time expires. The refund follows the cancellation policy snapshot.
51. An inquiry moves through `new`, `contacted`, `viewing`, `applied`, `won` or `lost`. Marking it `lost` needs a reason. A viewing slot cannot take more bookings than its capacity, and a person cannot hold two viewings at the same time.
52. A tenant can ask to extend a lease or to move out early. An approved extension moves the end date and adds rent charges. An approved early move-out sets the end date and applies rule 18. Fees for either come from settings.

### 5.7 HR, payroll-ready (M9)

**Tables**

`employees`, `employee_private`, `compensation`, `shifts`, `schedules`, `holidays`, `attendance`, `attendance_corrections`, `overtime_requests`, `leave_types`, `leave_balances`, `leave_requests`, `leave_ledger`, `pay_periods`, `payroll_inputs`, `hr_settings`, `employee_documents`.

**Rules**

53. An employee record exists on its own. It does not need a login, and a login does not need an employee record.
54. Linking a login to an employee record changes that login's role from `tenant` to `employee`. Setting an employee's property in HR does not change caretaker access; the screen reminds HR to update `property_staff`.
55. Government ID numbers, birth date, home address and bank details are in `employee_private`, readable only by `hr`, `payroll` and `admin`. They never appear in a list, an export other than payroll, or a log.
56. Pay is a row in `compensation` with an effective date. A raise is a new row. No row is edited or deleted.
57. A shift has a start, an end and a break. A schedule assigns one shift to one employee on one date. An employee has at most one schedule per date.
58. `holidays` lists regular and special days per year. The payroll-ready export marks hours worked on them; it does not price them.
59. An employee clocks in and out on `/staff`. An employee has at most one open attendance record. Clock-in records time and, if the browser allows, location.
60. An employee cannot edit attendance. They file a correction with a reason, and a supervisor or HR approves or declines it. The original times are kept.
61. Late minutes, undertime minutes and absences are computed from the schedule and attendance, never typed.
62. Overtime counts only when a request for it was approved. Unapproved extra time is recorded but not counted.
63. Each leave type has a yearly allowance, whether it is paid, and whether it carries over.
64. A leave request names a type and dates. It is approved or declined by a supervisor or HR. It cannot overlap another approved leave, and it cannot exceed the balance for a paid type.
65. Leave balances change only through `leave_ledger` rows: a grant, a use, a reversal, a carry-over.
66. A pay period has a start, an end and a status: `open`, `review`, `locked`. Periods do not overlap.
67. Locking a pay period freezes every attendance, leave and overtime record inside it. Nothing in a locked period changes. A correction after locking is entered as an adjustment in the next open period.
68. Locking produces `payroll_inputs`, one row per employee: days worked, hours, late and undertime minutes, approved overtime by kind, paid and unpaid leave days, holiday hours, and the compensation row in force. It downloads as a CSV. It contains no computed pay.
69. These actions are written to `audit_log`: reading or changing `employee_private`, a new compensation row, an approved correction, locking a period, downloading the export.

### 5.8 KPI and reporting (M10)

**Tables**

`expenses`, `occupancy_daily`, `kpi_definitions`, `kpi_targets`, `chart_annotations`, `kpi_settings`.

**Rules**

70. Each KPI is computed by exactly one function in `lib/kpi/`. Every screen, report, alert and email calls that function. No page computes a figure of its own.
71. The scheduled route writes one `occupancy_daily` row per unit and bed per Manila day with its status. Occupancy over a period is computed from these rows, so it does not change when history is looked at later.
72. Resolving a ticket with a cost creates exactly one `repairs` expense linked to it. Changing the ticket's cost updates that expense, and no second one is created.
73. An expense has a date, a property (or none, for overhead), a category (`repairs`, `utilities`, `payroll`, `taxes`, `insurance`, `supplies`, `other`), an amount and an optional receipt file.
74. An expense is corrected by voiding it and entering a new one. Voids and edits are written to `audit_log`.
75. The KPIs are: occupancy rate, vacant days, average days to rent, rent billed, rent collected, collection rate, arrears and arrears aging, deposit liability, revenue per available unit, expenses by category, net operating income, inquiry to viewing rate, viewing to application rate, application to lease rate, average ticket resolution time, open blocking tickets, headcount, attendance rate, late rate, leave days taken, overtime hours, payroll cost ratio.
76. A target is a row with a KPI, a property or all properties, a value and an effective month. A changed target is a new row; the old one stays.
77. Every KPI page can be shown by month, quarter or year, for one property or all, with the previous period and the same period last year beside it.
78. Changes to `kpi_settings` and to targets are written to `audit_log`.
79. An alert fires when a KPI crosses its threshold. It is sent once per KPI per period, not on every run.
80. An admin can pin a dated note to a chart (for example "rent raised"), shown on every chart covering that date.
81. Money KPIs are visible to `admin` and `staff`. HR KPIs are visible to `hr`, `payroll` and `admin` only. A weekly summary is emailed to admins.

---

## 6. Screens

### 6.1 Public site

- **Home and search**: search by area, type (house, commercial, bed), price range and move-in date. Results as a list and on a map.
- **Listing page**: photos, description, what is included, house rules, map, the move-in cost breakdown (rule 44), and one main action: "Book now" when rule 42 allows, otherwise "Apply". Also "Ask a question" and "Schedule a viewing".
- **Area pages**: one page per area with its available listings.
- **Favorites**: saved listings, for signed-in visitors.
- **Booking flow**: details, review of the breakdown, payment, confirmation with the booking code.
- **Sign in, sign up, reset password.**

### 6.2 Tenant portal (`/account`)

Overview; my applications; my bookings (code, hold until, cancel); my lease (terms, contract file); charges and payments (pay online, upload a proof, receipts); requests (extension, early move-out, notice); checklists to acknowledge; maintenance tickets; profile.

### 6.3 Back office (`/admin`)

- **Operations dashboard**: units by status, arrivals and move-outs this week, charges due and overdue, proofs to review, open tickets, expiring leases and holds.
- **Inventory**: properties, units, beds, photos, status with its log, assets, keys, meters.
- **Leads**: inquiry board, viewing calendar and slots.
- **Bookings**: applications, reservations, check-in by code.
- **Leases**: list, detail with charge schedule, activate, notice, end, requests.
- **Finance console**: charges, record a payment, proofs to review, refunds, receipts, ledger, late fees, deposits.
- **Checklists**: move-in and move-out, with photos.
- **Maintenance**: ticket list and detail, blocking flag, cost.
- **Reports**: rent roll, collections, arrears aging, deposit liability, occupancy, expenses. Each downloads as CSV.
- **Settings**: fees, hold lengths, grace days, late fee, rates, policies, business details, users and roles, caretaker assignments.

Caretakers see only Inventory, Check-in, Checklists and Maintenance, and only for their properties.

### 6.4 Staff self-service (`/staff`)

Clock in and out; my schedule; my attendance and corrections; overtime requests; leave balances and requests; my documents.

### 6.5 HR back office (`/admin/hr`)

Employees and private details; compensation; shifts and schedules; holidays; attendance review; corrections and overtime to approve; leave types, balances and requests; pay periods, review, lock and export.

### 6.6 KPI dashboards (`/admin/kpi`)

Overview; occupancy; revenue and collections; expenses and NOI; leads funnel; maintenance; HR. Each with period and property filters, targets, annotations (rules 75 to 80), and an alerts list.

### 6.7 For every screen

Works at 360 px wide with no sideways scroll. Every action has a visible result. Every list has an empty state and a loading state. Errors say what happened and what to do next. Forms keep what was typed when they fail.

---

## 7. Security, privacy and quality

- Row Level Security on every table, tested per role (§10).
- Secrets only in environment variables on the server. The service key is never sent to the browser.
- Tenant IDs, proofs, contracts and HR records are personal data: private buckets, signed links, no personal data in logs or in addresses.
- Card details never touch this system; the gateway's hosted page collects them.
- Rate limits on sign-in, inquiry, booking and proof upload.
- `audit_log` is append-only and records who, what, when, the record, and the values before and after.
- A privacy notice and consent checkbox on every form that collects personal data, as the Data Privacy Act of 2012 requires.
- Uploads are limited by type and size and are given new names.
- Pages are fast on a mid-range phone: listing images are resized and lazy-loaded.

---

## 8. Technical notes

### 8.1 Environment variables

`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `NEXT_PUBLIC_SITE_URL`, `CRON_SECRET`, `PAYMENT_PROVIDER`, `PAYMENT_SECRET_KEY`, `PAYMENT_WEBHOOK_SECRET`, `EMAIL_API_KEY`, `EMAIL_FROM`.

With no payment keys, online payment and online booking are switched off and say so; offline payment still works. With no email key, notifications are in-app only. The app never pretends a payment or an email went through.

### 8.2 Layout of the code

`app/(public)`, `app/account`, `app/admin`, `app/staff`, `app/api`; `lib/<module>/` for each module's rules; `lib/kpi/` for KPI functions; `supabase/migrations/` for schema and policies; `tests/` for unit and policy tests; `e2e/` for browser tests.

A rule that changes more than one table is a database function or one server transaction, never a sequence of calls from the browser.

### 8.3 Scheduled route

`/api/cron`, hourly, refuses requests without the secret. In order:

1. Expire unpaid orders and their `pending_payment` reservations (rules 29, 43).
2. Expire holds past `hold until` and create refunds due (rules 50, 34).
3. Retry refunds that are `pending`.
4. Create rent charges that are missing for active leases (rule 15).
5. Add late fees (rule 39).
6. Send payment reminders (rule 40).
7. Alert on leases ending within the number of days in settings.
8. Send HR reminders: unapproved corrections, leave and overtime; a pay period ready for review.
9. Write the occupancy snapshot for the Manila day (rule 71).
10. Check KPI alerts (rule 79).
11. On Monday morning, email the weekly summary (rule 81).

Every job can run twice with no second effect.

---

## 9. Build order

Each step ends with its tests passing, a commit, and a short note of what now works. Do not start a step before the one before it is done.

| Step | Phase | Build |
|---|---|---|
| 1 | A | Project set-up: Next.js, Tailwind, lint, tests, Supabase client, schema `rentals`, deployment |
| 2 | A | Auth: sign up, sign in, reset; `profiles`; the five roles; route protection; admin user screen |
| 3 | A | Platform services: `settings`, `notify()` and `notifications`, `audit_log`, storage buckets, `property_staff`, the scheduled route with no jobs yet |
| 4 | B | Inventory: owners, properties, units, beds, photos |
| 5 | B | Status: the status rules 2 to 9, `status_log`, the unique indexes of rule 7 |
| 6 | B | Public site: search, filters, map, listing page with cost breakdown, area pages, favorites |
| 7 | C | Leads and viewings: inquiry form and board, slots, viewing booking |
| 8 | C | Applications and staff holds: apply, review, approve or decline; reservations with no fee |
| 9 | C | Leasing: tenants, leases, activation, charge schedule, notice, end, lease requests |
| 10 | D | Offline billing: record payments, charge status, receipts, ledger, late fees, reminders |
| 11 | D | Tenant portal: lease, charges, upload a proof, receipts, requests; staff proof review |
| 12 | D | Payment gateway: orders, hosted checkout, webhooks, refunds, finance console |
| 13 | D | Online booking: holding fee, booking code, cancellation policies, expiry and automatic refunds, check-in |
| 14 | E | Assets, keys and meters, and utility charges |
| 15 | E | Move-in and move-out checklists, damage summary, deposit settlement |
| 16 | E | Maintenance tickets, blocking tickets, costs |
| 17 | E | Expenses, operations dashboard, reports with CSV |
| 18 | F | HR records: employees, private details, compensation, documents, `hr_role` |
| 19 | F | Shifts, schedules, holidays, attendance, corrections, overtime |
| 20 | F | Leave types, balances, requests, ledger |
| 21 | F | Pay periods, locking, payroll-ready export |
| 22 | G | KPI functions, occupancy snapshot, definitions, targets |
| 23 | G | KPI dashboards, annotations, alerts, weekly email |
| 24 | H | Hardening: policy tests for every table, end-to-end tests, accessibility pass, seed and demo data, deployment check |

---

## 10. How we know it works

Automated, and run before every commit:

- **Rules**: a test for each numbered rule that can be tested without a browser, named by its rule number.
- **Policies**: for every table, a test per role proving what it can and cannot read and write.
- **Money**: proration, allocation oldest-first, late fee once, refund never above paid, holding fee credited once, with hand-worked figures.
- **Idempotency**: the same webhook delivered three times counts once; the scheduled route run twice changes nothing the second time.
- **Concurrency**: two checkouts for the same bed at the same moment; exactly one succeeds.

End to end, in a browser, at the end of phases C, D, E and at step 24:

1. Visitor finds a listing, books a viewing, applies; staff approve, activate the lease; the listing disappears.
2. Tenant books a bed online, pays the fee in the gateway's test mode, receives a code, is checked in, acknowledges the move-in checklist.
3. Tenant pays rent online and by proof; receipt and ledger match; a late fee appears once after the grace days.
4. A reservation is left unpaid and expires; the bed is available again; nothing was charged.
5. Notice, move-out checklist with one damaged item, deduction, refund of the remainder; the unit is available.
6. A caretaker signed in to property A cannot open anything of property B, by screen or by direct address.
7. An employee clocks in and out, files a correction and a leave; a supervisor approves; the period is locked; the export matches; a further change is refused.
8. The occupancy and collection figures on the operations dashboard, the report and the KPI page are the same numbers.

A step is not done while any of its tests fails, and a failing test is never deleted or skipped to make a step pass.

---

## 11. For the owner to decide

The system runs with the defaults below, but each should be confirmed before real tenants use it.

1. Business details shown on receipts and the site: registered name, address, contact numbers, email, tax details.
2. The properties, units and beds, with rent, and the photos to use.
3. Deposit months, advance months and holding fee, per type of unit.
4. How long a hold lasts after the fee is paid, and how long an unpaid checkout lasts.
5. The cancellation policy: how much of the holding fee is returned, by days before move-in.
6. Grace days and the late fee: a fixed amount or a percent.
7. Electricity and water rates, or whether tenants pay the utility companies directly.
8. Fees for extension and early move-out, and the notice period.
9. The payment gateway account and which methods to offer; where offline payments are sent.
10. The email address notifications are sent from.
11. Who the staff, caretakers and HR roles are, and the refund limit for staff.
12. Shifts, leave types and allowances, pay period dates.
13. KPI targets and alert thresholds.
14. The privacy notice text and the house rules.

---

## 12. Open points

### 12.1 Defaults chosen by the builder

The source documents this section would normally reconcile were not supplied. These are the choices made in their place.

| Topic | Default in this spec | Status |
|---|---|---|
| Payment gateway | PayMongo, behind an interface | Owner to confirm |
| Email provider | Resend | Owner to confirm |
| Database placement | Schema `rentals` in the shared `wellsha-suite` project, because the free plan allows no third project | Decided by owner; revisit if the plan is upgraded |
| Shared sign-in | Supabase Auth in `wellsha-suite` is shared by anything else that uses it in that project; today nothing else does | Owner to confirm |
| Hourly scheduled route | Needs a Vercel plan that allows hourly schedules; on the free plan it runs once a day and expiry is also checked whenever a listing or checkout is opened | Owner to confirm |
| Unpaid checkout lifetime | 30 minutes | Owner to confirm |
| Hold after fee is paid | 3 days | Owner to confirm |
| Grace days, late fee | 5 days, 2% of the rent charge | Owner to confirm |
| Staff refund limit | ₱5,000 | Owner to confirm |
| Partial months | Charged by the day (rule 15) | Owner to confirm |
| Deposit refund | By staff, offline or through the gateway, after the move-out checklist | Owner to confirm |
| Commercial leases | Same rules as residential; no VAT or withholding handling | Owner to confirm |
| Sign-up | Anyone can sign up as a tenant; staff accounts are created by an admin | Owner to confirm |
| Language | English only | Owner to confirm |

### 12.2 Known limits

- No accounting export and no tax documents.
- Payroll is prepared here and computed elsewhere.
- One operator. A second business needs its own deployment.
