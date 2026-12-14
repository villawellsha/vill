# SPEC-06 — Owner's KPI dashboard for Villa Wellsha Events and Staycation (MVP)

One screen that tells the owner whether the villa is winning: booking revenue, costs, the enquiry-to-booking pipeline and operations KPIs. Numbers are entered by hand each week or imported from CSV, then shown with judgment (targets, trends, alarms), not just charts.

**How to use this file:** put it in an empty repo, read it fully, then build in the order given in section 11. Section 2 lists the assumptions already made for you; build on them without asking. Ask the owner only when something here contradicts itself or cannot be built as written.

---

## 1. Stack (do not deviate)

- Next.js 15 App Router, TypeScript (strict), Tailwind CSS, shadcn/ui, Recharts (a version that supports React 19).
- Database: `node:sqlite` (built into Node, no native add-on). Requires Node 22.13 or later; put that in `engines` and `.nvmrc`.
- One singleton connection in `lib/db.ts`. Database file at `data/kpi.db` (git-ignored). `PRAGMA journal_mode = WAL` and `PRAGMA foreign_keys = ON` on open.
- No cloud services, no ORM, no AI or external APIs.
- **Seed on first boot:** when the database file does not exist, create the schema and load 26 weeks of seed data automatically.
- All database access happens on the server. Charts are client components that receive ready-to-draw data as props; they do no calculation of their own.
- Dashboard pages are always rendered fresh (no caching), so a saved entry shows up everywhere at once.
- Validation with zod on every server action input.
- Tests with Vitest, using an in-memory database (`:memory:`).
- Currency is Philippine peso. Timezone is `Asia/Manila` everywhere. **Weeks start on Monday** and are identified by the Monday's date.

### Environment variables

| Name | Purpose |
|---|---|
| `ADMIN_PASSWORD` | Owner: full access |
| `VIEWER_PASSWORD` | Viewer (for example the villa manager): read-only access to the dashboard and review |
| `SESSION_SECRET` | Key for signing the session cookie (HMAC-SHA256) |

Provide `.env.example`. If `VIEWER_PASSWORD` is unset, viewer login is simply unavailable. Refuse to start login if the two passwords are identical. In production, refuse to log anyone in until `ADMIN_PASSWORD` and `SESSION_SECRET` are set.

### Scripts

`npm run dev`, `npm run build`, `npm run start`, `npm run test`, `npm run lint`, `npm run db:reset` (delete and reseed), `npm run db:empty` (schema and metric definitions only, no entries).

---

## 2. Assumptions already decided

These fill gaps. Build on them; they are listed so the owner can change them later.

1. **The business name is "Villa Wellsha Events and Staycation"** and lives in one file, `lib/brand.ts`.
2. **Revenue is counted in the week the event or stay happens,** not the week the guest paid. Money actually received that week (deposits, balances) is a separate metric, Cash collected. Refundable damage deposits are never counted in either.
3. **A booking is counted once,** in the week it starts. An overnight stay that begins on Sunday belongs to that week.
4. **The pipeline is enquiries → reservations → confirmed.** An enquiry is any new message or call asking about a date. A reservation is a booking submitted with a payment reference. Confirmed means the deposit was verified. All three are counted in the week they happened.
5. **"This week" on the dashboard means the latest week that has data,** not the calendar week in progress, because a week is entered after it ends. A week picker lets the owner look at earlier weeks.
6. **Derived metrics are a fixed list in code** (gross margin %, conversion % and average booking value). The owner can set their targets and alarms but cannot write new formulas in this version.
7. **A week belongs to the month its Monday falls in.** This is how the monthly view and the funnel group weeks.
8. **Monthly figures** are sums for peso and count metrics, an average for percentages that are entered directly, and recalculated from the monthly sums for derived metrics.
9. **Exactly on target is not a breach.**
10. **A missing week breaks an alarm streak.** It is never treated as a breach or as a pass. Missing data for the current week is shown as its own amber "no data" notice.
11. **Percentages are stored as 0 to 100** (92.5 means 92.5%).
12. **One owner note per week.**
13. **Metrics that have data are archived, not deleted.** The metrics that feed the derived ones cannot be archived.
14. **The review page is written by rules, not by AI.**
15. **Entered values cannot be negative** in this version.
16. **All seeded numbers and targets are invented placeholders,** not the villa's real figures. The owner runs `npm run db:empty`, sets real targets, and starts entering.

---

## 3. Data model

Dates are `TEXT` in `YYYY-MM-DD`; every `week_start` must be a Monday (enforce in code and with a `CHECK` on day of week). Values are `REAL`.

```
metrics           id, key UNIQUE, name, help NULL,    -- help = one line on what to count
                  unit ('peso'|'percent'|'count'),
                  direction ('up'|'down'),          -- up = higher is better
                  category ('revenue'|'cost'|'pipeline'|'ops'),
                  kind ('entered'|'derived'),
                  aggregation ('sum'|'average'),    -- for the monthly view
                  placement ('scorecard'|'ops'|'none'),
                  target NULL, alarm_weeks NULL,
                  sort, active, system              -- system = feeds a derived metric

targets_override  id, metric_id FK, week_start, target, UNIQUE(metric_id, week_start)

entries           id, metric_id FK, week_start, value,
                  source ('manual'|'csv'), updated_at,
                  UNIQUE(metric_id, week_start)
                  -- only for metrics of kind 'entered'

notes             id, week_start UNIQUE, text, updated_at
```

Indexes: `entries(week_start)`, `targets_override(metric_id, week_start)`.

- `key` is lowercase letters, digits and underscores, and cannot be changed after creation.
- Derived metrics have a row in `metrics` (so they can carry a target, alarm rule and placement) but never have rows in `entries`. Reject any attempt to write one, in the form, in the CSV import and in the server action.

---

## 4. Core rules — where the judgment lives

Put all of this in `lib/kpi/` as pure functions (`weeks.ts`, `derived.ts`, `series.ts`, `alarms.ts`, `review.ts`) so it can be tested without the UI. Every page reads through these functions; no page does its own maths.

### 4.1 Weeks and the reference week

- A week is the 7 days from Monday to Sunday in Manila time.
- The **reference week** is the latest week with at least one entry, no later than the current calendar week. Everything on the dashboard and review is "as of" this week unless another is picked with `?week=YYYY-MM-DD`.
- A value for a metric and week is either a number or **missing**. Missing is never converted to zero, anywhere.

### 4.2 Derived metrics

| Key | Unit | Formula |
|---|---|---|
| `gross_margin_pct` | percent | `(revenue − direct_costs) ÷ revenue × 100` |
| `conversion_pct` | percent | `confirmed ÷ enquiries × 100` |
| `avg_booking_value` | peso | `revenue ÷ bookings_held` |

- Calculated on read, never stored.
- If any input is missing, or the divisor is zero, the result is missing.
- Examples: revenue ₱64,000 and direct costs ₱19,200 gives 70.0%. 40 enquiries and 9 confirmed gives 22.5%. Revenue ₱64,000 from 8 bookings gives ₱8,000.

### 4.3 Targets

The target for a metric in a given week is the override for that week if one exists, otherwise the metric's constant target, otherwise none. A metric with no target has no target bar and can never alarm. Overrides are how the owner sets a higher bar for peak weeks such as December.

### 4.4 Week-on-week change

- Compare the reference week with the calendar week immediately before it. If either is missing, show "—" with no arrow or colour.
- Peso and count metrics show the change as a percentage; percentage metrics show it in percentage points ("+2.1 pts").
- **The arrow shows which way the number moved. The colour shows whether that is good.** Up-is-better: a rise is green, a fall is red. Down-is-better: a fall is green, a rise is red. A change smaller than 0.5% (or 0.1 points) is neutral grey.
- Example: cancellations going from 3 to 1 shows a down arrow in **green**.

### 4.5 Versus target

- Up-is-better: on target when `value ≥ target`. Down-is-better: on target when `value ≤ target`.
- The bar on each tile shows value against target and is coloured by on or off target. For down-is-better metrics, label it so it reads correctly ("3 of max 1").

### 4.6 Alarms

- A week is a **breach** when the metric has a value and a target and is off target (4.5).
- A metric is **in alarm** when `alarm_weeks` is set and the most recent `alarm_weeks` calendar weeks ending at the reference week are all breaches. A missing week in that window means no alarm.
- The **streak** is the number of consecutive breach weeks counting back from the reference week; it can be longer than `alarm_weeks`.
- The alarm **clears** as soon as the reference week is on target.
- Alarm text is plain language built from the metric: "Gross margin 3 weeks below 65%", "Cancellations 4 weeks above 1". Use the streak length, the direction ("below" for up-is-better, "above" for down-is-better) and the current target with its unit.
- Separately, any active metric with no value in the reference week produces an amber notice: "No data for Weekend slots booked this week". This is not an alarm.

### 4.7 Monthly view

- Group weeks by the month of their Monday.
- Sum metrics: the sum of the weeks that have values; the monthly target is the sum of those weeks' targets.
- Average metrics: the mean of the weeks that have values.
- Derived metrics: apply the formula to the monthly sums of their inputs.
- A month with no values is missing. A month with some weeks missing, or still in progress, is drawn with a lighter fill and labelled with how many weeks it covers ("3 of 4 weeks").

### 4.8 Roles

- **Owner** can use everything.
- **Viewer** can open `/` and `/review` only. Any other page redirects to `/`, and every server action that changes data rejects a viewer session. Navigation links the viewer cannot use are not shown.

---

## 5. Pages

1. **`/login`** — one password field. The password decides the role.

2. **`/` — the dashboard. This is the whole point.** Top to bottom:

   a. **Header** — business name, "Week of 7–13 December 2026", the week picker, and a count of active alarms that jumps to the alarms panel.

   b. **Scorecard row** — one tile per metric with placement `scorecard` (seeded: Booking revenue, Gross margin %, Cash collected, New enquiries, Conversion %). Each tile shows the value, the versus-target bar, the week-on-week arrow and change, and a 12-week sparkline with gaps where data is missing. A tile in alarm has a red edge.

   c. **Revenue chart** — weekly bars for 26 weeks against a target line (the line follows per-week overrides). A toggle switches to monthly. Bars are tinted by on or off target. Weeks with an owner note show a dot above the bar; hovering or tapping shows the note.

   d. **Cost stack** — stacked areas for every cost-category metric, with revenue drawn as a line over them, for 26 weeks. The space between the stack and the line is the week's surplus.

   e. **Funnel** — enquiries → reservations → confirmed for the month of the reference week, with the conversion percentage between each stage and overall. Uses the monthly sums.

   f. **Ops strip** — compact tiles for every metric with placement `ops`: value, change and on or off target.

   g. **Alarms panel** — one red card per metric in alarm with the plain-language text, the streak, and a small chart of the breaching weeks against target. Amber "no data" notices follow. If nothing is in alarm, show a calm "All clear" state rather than an empty box.

3. **`/entry`** (owner) — pick a week (defaults to the latest week that is not fully entered; future weeks are not allowed). A grid lists every active metric grouped by category, with its one-line help text and last week's value ghosted beside each input for reference.
   - Derived metrics are shown greyed out, update live as their inputs are typed, and cannot be edited.
   - Inputs accept `64,300`, `₱64,300` and `92.5%` and show the unit.
   - Clearing a field and saving removes that entry, making the week missing for that metric.
   - A note field for the week.
   - One Save button writes the whole week in a single transaction.
   - A CSV import button (section 6).

4. **`/metrics`** (owner) — list, create and edit metrics: name, key, help text, unit, direction, category, monthly aggregation, placement, constant target, alarm after N weeks, sort order, active. For each metric, a small table of per-week target overrides (add, edit, remove). Derived metrics can be edited for target, alarm, placement and name only.

5. **`/review`** — the Monday summary for the reference week, generated by rules:
   - **Headline** — one sentence: how many scorecard metrics are on target and how many alarms are active.
   - **What improved** and **What got worse** — metrics ranked by the size of their week-on-week change in the good or bad direction, each with a plain sentence ("Booking revenue rose 8.2% to ₱68,400, above the ₱60,000 target").
   - **Active alarms**, marking those that are new this week, and **Cleared this week**.
   - **Missing data** for the week.
   - **Owner's note** for the week, if any.
   - A **Print** button. The printed page is one A4 portrait sheet: no navigation, no buttons, black text on white, the scorecard as a compact table, then the sections above. It must fit on a single page with the seed data.

---

## 6. CSV import

- Header row required: `week_start,metric_key,value`.
- Handle files saved from Excel: byte-order mark, Windows line endings, quoted fields, blank trailing lines. Values may contain `₱`, commas and `%`.
- Dates as `YYYY-MM-DD` or `MM/DD/YYYY`.
- **Preview before saving:** show counts of rows that are new, rows that will replace an existing value (with old and new values side by side), rows identical to what is already stored, and every rejected row with its line number and reason:
  - unknown metric key
  - derived metric
  - date is not a Monday (say which Monday that week starts on)
  - week in the future
  - value is not a number, or is negative
- On confirm, save all valid rows in one transaction. A row for a metric and week that already exists **replaces** the value; it is never added to it. Importing the same file twice changes nothing the second time. If a metric and week appear twice in one file, the last row wins and the preview says so.
- Offer a "download template" link with the header and one example row per entered metric.

---

## 7. Auth

- `/login` compares the password to `ADMIN_PASSWORD` then `VIEWER_PASSWORD` using timing-safe comparisons.
- On success set a cookie holding the role, an expiry and an HMAC-SHA256 signature made with `SESSION_SECRET`: `HttpOnly`, `SameSite=Lax`, `Secure` in production, 30-day lifetime.
- `middleware.ts` protects every route except `/login` and applies the viewer restrictions. Every server action checks the cookie and the role itself.
- Five failed attempts from one IP locks login for 15 minutes (in-memory counter is fine). Include a logout button.
- Send `X-Robots-Tag: noindex` and `Cache-Control: no-store` on every page.

---

## 8. Seed metrics and data

Loaded automatically on first boot. The 26 weeks end at the last completed week before the day the seed runs. Use a fixed random seed so every fresh database is identical.

| Key | Name | What to count | Unit | Better | Category | Monthly | Placement | Target | Alarm weeks |
|---|---|---|---|---|---|---|---|---|---|
| `revenue` | Booking revenue | Package price of every event and stay held this week | peso | up | revenue | sum | scorecard | 60,000 | 3 |
| `cash_collected` | Cash collected | Deposits and balances received this week, not damage deposits | peso | up | revenue | sum | scorecard | 55,000 | 3 |
| `direct_costs` | Direct costs | Laundry, cleaning, supplies and event helpers for this week's bookings | peso | down | cost | sum | none | — | — |
| `opex_payroll` | Staff pay | Regular staff wages | peso | down | cost | sum | none | 12,000 | 4 |
| `opex_utilities` | Utilities | Electricity, water, internet, pool upkeep | peso | down | cost | sum | none | 8,000 | — |
| `opex_marketing` | Marketing | Ads and promotions | peso | down | cost | sum | none | 3,000 | — |
| `opex_other` | Other expenses | Repairs and everything else | peso | down | cost | sum | none | — | — |
| `enquiries` | New enquiries | New messages and calls asking about a date | count | up | pipeline | sum | scorecard | 40 | 3 |
| `reservations` | Reservations | Bookings submitted with a payment reference | count | up | pipeline | sum | none | — | — |
| `confirmed` | Confirmed | Bookings whose deposit was verified | count | up | pipeline | sum | none | — | — |
| `bookings_held` | Bookings held | Events and stays that took place | count | up | ops | sum | ops | 8 | — |
| `weekend_slots_pct` | Weekend slots booked | Share of Friday-to-Sunday slots that were booked | percent | up | ops | average | ops | 70 | 2 |
| `cancellations` | Cancellations | Bookings cancelled this week | count | down | ops | sum | ops | 1 | 3 |
| `overdue_balances` | Overdue balances | Bookings that reached 24 hours before start with balance unpaid | count | down | ops | sum | ops | 0 | — |
| `gross_margin_pct` | Gross margin | — | percent | up | revenue | derived | scorecard | 65 | 3 |
| `conversion_pct` | Conversion | — | percent | up | pipeline | derived | scorecard | 20 | 4 |
| `avg_booking_value` | Average booking value | — | peso | up | revenue | derived | ops | 7,000 | — |

"derived" in the Monthly column means the metric is of kind `derived` and is recalculated from monthly sums (4.7); store `average` in its `aggregation` column, which is then ignored. `revenue`, `direct_costs`, `enquiries`, `confirmed` and `bookings_held` are system metrics. **All targets and all seeded values are invented placeholders** for the owner to replace.

The data should feel like a real small venue, slightly messy:

- Revenue trends gently upward with week-to-week noise, higher weeks around holidays, and one clearly bad week.
- **Exactly two metrics in alarm at the reference week:** gross margin (below 65% for the last 3 weeks, because direct costs crept up) and cancellations (above 1 for the last 4 weeks). No other metric is in alarm.
- One metric that was in alarm two weeks ago and has recovered, so "cleared" has something to show in history.
- One week where weekend slots booked was not recorded, to show a gap.
- Two or three per-week target overrides on revenue (a higher target for a peak week).
- Three owner notes on different weeks ("Typhoon, 2 events moved", "Launched FB ads", "New laundry service, higher cost").
- Funnel numbers stay consistent: confirmed ≤ reservations ≤ enquiries every week.

The seed must check its own promises (exactly two alarms, funnel consistency) and fail loudly if they do not hold.

---

## 9. Tests (write these before the code they test)

In `tests/`, running against an in-memory database:

1. Weeks: any date maps to its Monday in Manila time, including around midnight and across a year boundary; a non-Monday `week_start` is rejected.
2. Derived metrics: the three examples in 4.2; a missing input gives missing; zero revenue, zero enquiries or zero bookings held gives missing, not zero or an error.
3. Derived metrics cannot be written through the entry action or the CSV import.
4. Week-on-week colour: an improving down-is-better metric is green with a down arrow; a worsening one is red; a missing previous week gives no change.
5. Versus target: exactly on target is on target in both directions, including a down-is-better target of 0.
6. Alarms: no alarm at N−1 breach weeks; alarm at N; streak keeps counting past N; clears the week the metric is back on target; a missing week inside the window prevents the alarm; per-week overrides are used for their weeks; no target or no `alarm_weeks` never alarms.
7. Alarm text is correct for an up-is-better and a down-is-better metric.
8. Monthly view: sums, averages and recalculated derived figures match hand-worked numbers; a partial month is flagged; an empty month is missing.
9. Missing weeks stay missing in every series the charts receive (no zeros).
10. CSV import: importing the same file twice leaves identical data; a replaced value is replaced, not added; each rejection reason is reported with its line number.
11. Seed: exactly two metrics are in alarm at the reference week.
12. Roles: a viewer session is rejected by every data-changing action.

---

## 10. Design direction

**This must look like a cockpit, not a spreadsheet.** Treat the design pass as a required deliverable.

- **The five-second test:** the owner opens the page and knows within five seconds whether the week was good, and where to look if it was not. Hierarchy serves that: scorecard and alarms first, detail below.
- **Dark instrument-panel theme by default,** with a light theme for print. Deep neutral background, panels with subtle depth, one accent colour for data.
- **Colour means status and nothing else.** Green for good, red for bad, amber for missing data, used sparingly so an alarm stands out. Do not use red or green decoratively. Pair colour with an arrow or label so it is never the only signal.
- **Numbers are the heroes:** large, tabular figures in a distinctive typeface loaded with `next/font`; compact formats on tiles (`₱64.3k`, `70.0%`) with the full figure on hover.
- **Charts:** minimal gridlines, direct labels where possible, a clear target line, readable tooltips that show value, target and change. Missing weeks are visible gaps (do not connect lines across them). Gentle entry animation; respect `prefers-reduced-motion`.
- **Mobile:** the owner will check this on a phone. Tiles stack two per row, charts are full width and scrollable by touch, the alarms panel moves up to sit right under the scorecard.
- **Empty states:** with no entries, each panel explains what will appear and links to `/entry`. Nothing crashes and no chart draws a flat line of zeros.
- The entry and metrics pages are plain, fast and keyboard-friendly (Tab moves down the grid, Enter saves).

---

## 11. Build order

1. Database, metric definitions and seed on first boot.
2. Auth and roles.
3. The calculation layer in `lib/kpi/`. **Write the tests in section 9 first.**
4. Entry form and CSV import.
5. Scorecard row.
6. Revenue chart, cost stack and funnel.
7. Alarms panel and ops strip.
8. Metrics management.
9. Review page and print layout.
10. Design pass: cockpit, not spreadsheet. Then mobile.

Commit after each step. Run the tests and a production build before moving on.

---

## 12. Acceptance checklist

- [ ] A fresh clone plus `npm install` and `npm run dev` boots with 26 weeks of data and exactly two alarms showing.
- [ ] Entering a week updates every tile, chart and alarm as soon as it is saved, with no manual refresh.
- [ ] CSV import previews, replaces on the same metric and week, and never double-counts.
- [ ] Derived metrics cannot be hand-entered and always match the formula.
- [ ] An improving lower-is-better metric shows green.
- [ ] An alarm fires only after N consecutive breach weeks and clears on recovery.
- [ ] A week with no data shows as a gap in every chart, never as zero.
- [ ] A viewer can open only the dashboard and the review, and cannot change anything.
- [ ] The review prints on one A4 page.
- [ ] `npm run db:empty` followed by a visit to every page shows empty states and no crashes.
- [ ] `npm run test && npm run build` passes from a clean checkout.
- [ ] The dashboard passes the five-second test on a laptop and on a phone.

---

## 13. Non-goals for this version

Automatic figures from the booking or inventory systems; connections to accounting, GCash or bank systems; owner-written formulas; daily data entry; per-package breakdowns; forecasts and projections; multiple properties; individual user accounts; emailed or scheduled reports; AI-written commentary; negative values.

---

## Kickoff prompt

> Read SPEC.md and build it. Follow the build order in section 11 and write the tests in section 9 before the calculation layer. Use the assumptions in section 2 without asking. Ask me only when the spec contradicts itself or cannot be built as written. After each build step, run the tests and tell me in two or three lines what now works.
