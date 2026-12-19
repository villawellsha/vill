# spec-00-master.md — Triple R Rentals: Module Map

Version: 1.0 | Companion to: `SPEC.md` v2.0 (the consolidated build spec)

This file is the map. It lists every module, what each one owns, and how the modules connect. It contains no new requirements: the detailed rules, data model, screens, and build order live in `SPEC.md`, and the section and rule numbers below point there. If this file and `SPEC.md` ever disagree, `SPEC.md` wins.

---

## 1. The system in one paragraph

One operator rents out houses, commercial spaces, and beds. The **inventory** says what exists and what state it is in. The **public site** shows what is available. **Leads and viewings** and **booking** turn a visitor into an approved tenant with a hold on a unit or bed. **Leasing** turns that into a lease with a schedule of charges. **Commerce** collects the money. **Move-in, move-out, and deposits** record the unit's condition and settle the deposit. **Maintenance** keeps units rentable. **HR** manages the operator's own staff. **KPI dashboards** read all of it. A shared **platform core** provides logins, permissions, notifications, the audit log, and scheduled jobs.

---

## 2. Module list

| # | Module | What it does | Main records it owns | Who uses it | SPEC.md | Build steps |
|---|---|---|---|---|---|---|
| M0 | Platform core | Logins, roles, permissions, settings, notifications, audit log, file storage, scheduled jobs | `profiles`, `settings`, `notifications`, `audit_log`, `property_staff` | Everyone | §2, §4, §7, §8 | 1–3 |
| M1 | Inventory | Single source of truth for properties, units, beds, their status, and the assets, keys, and meters inside them | `owners`, `properties`, `units`, `beds`, `unit_media`, `status_log`, `assets`, `key_log`, `meter_readings` | Staff, caretaker | §5.2, §5.4 (rules 1–12, 23–24) | 4, 5, 14 |
| M2 | Public site | Search, filters, map, listing pages, move-in cost breakdown, area pages, favorites | `favorites` (reads M1) | Visitors, tenants | §6.1 | 6 |
| M3 | Leads and viewings | Inquiry pipeline and viewing scheduler | `inquiries`, `viewing_slots`, `viewings` | Visitors, staff | §5.6 (rule 51) | 7 |
| M4 | Booking | Applications, reservations and holds, online booking with a holding fee, booking code, cancellation policies, check-in | `applications`, `reservations`, `booking_events`, `cancellation_policies` | Tenants, staff, caretaker | §5.3 (rule 13), §5.6 (rules 42–50) | 8, 13 |
| M5 | Leasing | Tenants, leases, charge schedule, notice to vacate, extension and early move-out | `tenants`, `leases`, `charges`, `lease_requests` | Staff, tenants | §5.3 (rules 14–19), rule 52 | 9 |
| M6 | Commerce | Online and offline payments, orders, webhooks, refunds, receipts, late fees, reminders, ledger, finance console | `orders`, `order_items`, `payments`, `refunds`, `receipts`, `webhook_events`, `ledger_entries` | Tenants, staff, admin | §5.5 (rules 28–41) | 10, 12, 13 |
| M7 | Move-in, move-out, deposits | Condition checklists with photos, damage summary, deposit deductions and refund | `inspections`, `inspection_items`, `deposit_transactions` | Caretaker, staff, tenants | §5.4 (rules 20–22) | 15 |
| M8 | Maintenance | Tickets on a unit, bed, or asset; blocking tickets | `maintenance_tickets` | Tenants, caretaker, staff | rule 10, §6.3 | 16 |
| M9 | HR (payroll-ready) | Employee records, schedules, attendance, leave, pay periods, payroll-ready export | `employees`, `employee_private`, `compensation`, `shifts`, `schedules`, `holidays`, `attendance`, `leave_*`, `pay_periods`, `payroll_inputs`, and related | Employees, supervisors, HR, payroll | §5.7 (rules 53–69) | 18–21 |
| M10 | KPI and reporting | Expenses, KPI definitions, targets, dashboards, alerts, operations dashboard and reports | `expenses`, `occupancy_daily`, `kpi_definitions`, `kpi_targets`, `chart_annotations`, `kpi_settings` | Admin, staff, HR roles | §5.8 (rules 70–81), §6.3, §6.6 | 17, 22, 23 |

The **tenant portal** (`/account`), **back office** (`/admin`), **staff self-service** (`/staff`), and **HR back office** (`/admin/hr`) are surfaces, not modules: each shows screens from several modules (SPEC.md §6).

---

## 3. How the modules depend on each other

An arrow means "needs". Build and reason in this direction: a module can only rely on the ones it points to.

```mermaid
flowchart TD
    M0[M0 Platform core]
    M1[M1 Inventory]
    M2[M2 Public site]
    M3[M3 Leads and viewings]
    M4[M4 Booking]
    M5[M5 Leasing]
    M6[M6 Commerce]
    M7[M7 Move-in, move-out, deposits]
    M8[M8 Maintenance]
    M9[M9 HR]
    M10[M10 KPI and reporting]

    M1 --> M0
    M2 --> M1
    M3 --> M2
    M4 --> M1
    M4 --> M3
    M4 --> M6
    M5 --> M4
    M6 --> M5
    M7 --> M5
    M7 --> M6
    M8 --> M1
    M8 --> M5
    M9 --> M0
    M9 --> M1
    M10 --> M1
    M10 --> M3
    M10 --> M4
    M10 --> M5
    M10 --> M6
    M10 --> M8
    M10 --> M9
```

The same thing as a table:

| Module | Needs | Is needed by |
|---|---|---|
| M0 Platform core | nothing | every module |
| M1 Inventory | M0 | M2, M4, M5, M7, M8, M9, M10 |
| M2 Public site | M1 | M3, M4 |
| M3 Leads and viewings | M2 | M4, M10 |
| M4 Booking | M1, M3, M6 (for the holding fee) | M5, M10 |
| M5 Leasing | M4 | M6, M7, M8, M10 |
| M6 Commerce | M5 (charges to pay) | M4, M7, M10 |
| M7 Move-in, move-out, deposits | M1 (assets), M5, M6 | M10 |
| M8 Maintenance | M1, M5 | M10 |
| M9 HR | M0, M1 (properties) | M10 |
| M10 KPI and reporting | all of the above | nothing |

**One circular pair to know about:** M4 Booking and M6 Commerce need each other (a booking needs a payment; a payment for a booking needs the reservation). It is resolved by build order: offline billing and the payment gateway are built first (steps 10 and 12), then online booking is added on top (step 13). Before step 13, reservations are created by staff with no fee (step 8).

---

## 4. Integration points

Each row is one event that crosses a module boundary. These are the places where a change in one module must update another, and where bugs are most likely.

### 4.1 Inventory status drives everything

| When this happens | In module | These modules react | Rule |
|---|---|---|---|
| A unit or bed changes status | M1 | M2 shows or hides the listing within 60 seconds; M10 occupancy updates; `status_log` records it | 4, 9, 71 |
| A reservation is created (staff hold or checkout started) | M4 | M1 sets `reserved`; M2 hides the listing | 3, 7, 43 |
| A reservation expires, is declined, or is cancelled | M4 | M1 returns to `available`; M2 shows it again; M6 refunds the fee | 8, 34 |
| A lease is activated | M5 | M1 sets `occupied`; M4 marks the reservation `converted`; M6 receives new charges; M7 gets a draft move-in checklist; M3 marks the inquiry `won` | 14 |
| Notice to vacate is recorded | M5 | M1 sets `notice` and `available_from`; M2 shows "Available from"; M6 voids later rent charges | 18 |
| A lease ends | M5 | M1 sets `available` or `maintenance`; M6 voids future charges; requires M7 move-out checklist first | 19 |
| A blocking ticket opens or closes on a vacant unit | M8 | M1 sets `maintenance`, then `available`; M2 hides, then shows | 10 |

### 4.2 The tenant journey (M2 → M3 → M4 → M5 → M6 → M7)

| Step | From | To | What is handed over |
|---|---|---|---|
| Visitor sends an inquiry, optionally with a viewing slot | M2 | M3 | `inquiries` row, `viewings` row |
| Tenant books, or applies when there is no fee | M2 | M4 | `applications` row; with a fee, a `pending_payment` reservation |
| Holding fee is paid | M6 | M4 | Reservation becomes `active`; booking code issued | 
| Staff approve the application | M4 | M5 | `tenants` row and a draft `leases` row prefilled from the unit or bed |
| Lease is activated | M5 | M6 | Deposit, advance, and rent `charges`; the holding fee is credited to the first rent charge (rule 35) |
| Tenant is checked in by booking code | M4 | M7 | `checked_in_at` set; move-in checklist opens (rule 49) |
| Move-out checklist is completed | M7 | M6 | Damage summary becomes deposit deductions; remainder is refunded (rule 22) |

### 4.3 Money (M5, M6, M7, M10)

| When this happens | In module | These modules react | Rule |
|---|---|---|---|
| A payment is confirmed (webhook, staff entry, or approved proof) | M6 | M5 charge status is recomputed; a receipt and a ledger entry are written; the tenant is notified; M10 collection figures update | 16, 31, 38, 41 |
| A refund succeeds | M6 | M5 charge status is recomputed; ledger entry written; order marked refunded | 36 |
| A rent charge passes its due date plus grace days | M6 | M5 gets one `late_fee` charge | 39 |
| A meter reading is turned into a charge | M1 | M5 gets a `utility` charge on the active lease | 24 |
| A ticket is resolved with a cost | M8 | M10 gets one `repairs` expense | 72 |
| Deposit is deducted or refunded | M7 | M6 ledger entry; M10 deposit liability updates | 22, 41 |

### 4.4 People (M0, M1, M9, M10)

| When this happens | In module | These modules react | Rule |
|---|---|---|---|
| A login is linked to an employee record | M9 | M0 role changes from `tenant` to `employee` | 54 |
| A caretaker is assigned to a property | M0/M1 | Caretaker sees only that property's units, assets, keys, meters, checklists, and tickets | §4 |
| An employee's property is set in HR | M9 | Does **not** change caretaker access; HR is reminded to update `property_staff` | 54 |
| Attendance, leave, and overtime are recorded | M9 | M10 HR page reads them; nothing else changes | §5.8 |
| A pay period is locked | M9 | Attendance, leave, and overtime in that period are frozen; payroll-ready CSV is produced | 67, 68 |
| Payroll cost is known (computed outside this system) | outside | Typed into M10 as a `payroll` expense so NOI and payroll cost ratio are correct | §2 "Expenses" |

### 4.5 Reporting (everything → M10)

M10 only reads. It never writes to another module's records. Every figure shown anywhere (operations dashboard, reports, KPI pages, alerts, emailed summaries) comes from one function per KPI (rule 70), so two pages cannot show different numbers for the same thing.

---

## 5. Shared services (M0) used by every module

| Service | What it provides | Used for |
|---|---|---|
| Roles and Row Level Security | Tenant, employee, caretaker, staff, admin, plus `hr_role` | Who can see and do what, enforced in the database |
| `notify()` and `notifications` | One email and in-app channel with de-duplication | Booking, payment, viewing, lease, HR, and KPI messages |
| `audit_log` | One append-only log | Sensitive actions in every module (rules 26, 69, 74, 78) |
| Scheduled route | One job, run hourly | Order and reservation expiry, automatic refunds, recurring charges, late fees, reminders, lease expiry alerts, HR reminders, occupancy snapshot, KPI alerts, emailed summary (§8.3) |
| Storage | Public bucket for unit photos; private buckets with signed links for everything else | IDs, proofs, contracts, checklist and meter photos, HR documents |
| Settings | `settings`, `hr_settings`, `kpi_settings` | Fees, hold lengths, policies, business details, HR and KPI options |

---

## 6. Rules that span modules

These hold everywhere. A change that breaks one of them is wrong, whichever module it is made in.

1. **Inventory status is the only source of availability.** No module keeps its own copy of whether a unit or bed is free.
2. **`occupied` comes only from an active lease, and `reserved` only from a reservation.** Nobody sets them by hand (rule 3).
3. **A unit or bed has at most one active lease and one live hold**, enforced in the database (rule 7).
4. **Amounts are computed on the server from charges and settings**, and the amount charged equals the amount shown (rules 28, 44).
5. **A payment is counted once**, however many times a webhook arrives (rule 31).
6. **Money records are never edited or deleted.** Corrections are new rows: a refund, a void, a new compensation row, a new target row.
7. **Permissions are enforced in the database**, not only in screens (§4).
8. **Each KPI has one definition** (rule 70).
9. **A locked pay period does not change** (rule 67).

---

## 7. Build sequence by module

| Phase | Steps in SPEC.md §9 | Modules delivered | What works at the end |
|---|---|---|---|
| A. Foundation | 1–3 | M0 | Logins, roles, database, empty app |
| B. Inventory and site | 4–6 | M1 (core), M2 | Staff manage units and beds; visitors browse live listings |
| C. Leads to lease | 7–9 | M3, M4 (staff holds), M5 | Inquiries, viewings, applications, leases, charges |
| D. Money | 10–13 | M6, M4 (online booking) | Offline and online payment, online booking with a fee, refunds |
| E. Operations | 14–17 | M1 (assets, keys, meters), M7, M8, M10 (operations dashboard, reports) | **Complete rental platform** |
| F. HR | 18–21 | M9 | Staff records, attendance, leave, payroll-ready export |
| G. KPI | 22–23 | M10 (KPI dashboards) | Dashboards, targets, alerts |
| H. Release | 24 | all | Hardening, tests, deployment |

The system is usable at the end of phase E. Phases F and G add to it without changing what came before.

---

## 8. Where to look

| Question | Go to |
|---|---|
| What is in and out of the MVP? | `SPEC.md` §3 |
| What is a decision already made? | `SPEC.md` §2 |
| What tables and fields exist? | `SPEC.md` §5 (rental), §5.7 (HR), §5.8 (KPI) |
| What exactly should happen when X? | `SPEC.md` §5.2–5.8, rules 1–81 |
| What screens exist? | `SPEC.md` §6 |
| What order do I build in? | `SPEC.md` §9 |
| How do I know it works? | `SPEC.md` §10 |
| Where did the source documents disagree? | `SPEC.md` §12 |
| What must the business owner still decide? | `SPEC.md` §11 and the "Owner to confirm" rows of §12.1 |
