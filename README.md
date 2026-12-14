# Villa Wellsha — booking website and back office

A public site that turns visitors into booking requests for Villa Wellsha (event
place and Airbnb-style stay, Novaliches, Quezon City), plus a back office that
makes double-booking impossible. One venue, one booking at a time.

## Run it

Needs Node 24.

```bash
npm install
npm run dev
```

Open http://localhost:3000. The database is created and filled with demo data on
first start (`data/villa.db`). The back office is at `/admin`; in development the
password is `villa-admin`.

To start again from fresh demo data, stop the server and delete the `data` folder.

| Command | What it does |
| --- | --- |
| `npm run dev` | Development server |
| `npm test` | Tests for availability, pricing, booking rules, auth, forms and admin |
| `npm run typecheck` | Type check |
| `npm run lint` | Lint |
| `npm run build` then `npm start` | Production build and server |

## Settings (environment variables)

Copy `.env.example` to `.env.local`. None are needed for development.

| Variable | Needed | Purpose |
| --- | --- | --- |
| `ADMIN_PASSWORD` | Production | Back office password |
| `SESSION_SECRET` | Production | Signs the login cookie. Use a long random string |
| `SITE_URL` | Production | Public address, used in the sitemap and share previews |
| `RESEND_API_KEY` | Optional | Emails villawellsha@gmail.com on each new inquiry and booking |
| `RESEND_FROM` | Optional | Verified sender address for those emails |
| `DATABASE_PATH` | Optional | Where the SQLite file lives (default `./data/villa.db`) |
| `SEED_DEMO=0` | Optional | Start with an empty database instead of demo data |

In production nobody can sign in until `ADMIN_PASSWORD` and `SESSION_SECRET` are set.

## What is placeholder

Only the name, address, phone numbers, email and Facebook link are real.
Everything else was unknown when this was built and is seeded as a placeholder for
the owner to replace in `/admin`:

- **Rates, times, guest limits and inclusions** (Packages). Public prices are
  labelled "Sample rate" until "Rates are placeholders" is switched off in Settings.
- **Reviews and stats** (Content). Placeholder ones never appear on the live
  (production) site; the proof band shrinks to the trust badges until real ones exist.
- **Photos.** See `public/images/README.md` for the list to supply.
- **GCash number** (Settings). Until it is set, the confirmation page does not print one.
- **About, host and location notes** (Content). Passages starting "Placeholder:"
  are hidden on the live site.
- **Demo bookings and inquiries** (names start with "Demo:"). Start production
  with `SEED_DEMO=0` or a fresh database you have cleaned up.

## How the rules work

- Any two bookings compete for the same venue. Confirmed, ongoing and completed
  bookings hold it; pending, declined and cancelled ones do not.
- Two bookings conflict unless the turnover buffer (default 2 hours) separates
  them. A blackout blocks exactly its own hours.
- Confirming re-checks the calendar inside one database transaction and, if the
  date is taken, names the booking or blackout that holds it.
- Prices are computed on the server (weekend rate on Fri/Sat/Sun by default,
  extra-guest fee, deposit %) and saved on the booking. Later rate changes never
  alter existing bookings.

## Where things live

| Path | Contents |
| --- | --- |
| `lib/availability.ts`, `lib/pricing.ts` | The rules, as pure functions with tests |
| `lib/services/bookings.ts` | Booking rules that need the database |
| `lib/repo/*` | All SQL. Nothing else queries the database |
| `lib/db.ts`, `lib/seed.ts` | Connection, schema and first-boot demo data |
| `app/(site)` | Public pages |
| `app/admin` | Back office |
| `proxy.ts` | Blocks `/admin` without a valid session |
| `app/globals.css` | Design tokens (colours, radius, fonts) |
| `DECISIONS.md` | Every judgement call made during the build |

## Deploying

SQLite writes to a local file. **Do not deploy this build to Vercel as it is**:
Vercel's filesystem does not persist, so bookings would be lost. Choose one:

- **(a)** Host on a server with a persistent disk and keep SQLite, or
- **(b)** Replace the internals of `lib/db.ts` and `lib/repo/*` with Supabase
  Postgres, then deploy to Vercel.

After launch:

1. Replace placeholder photos, rates and reviews.
2. Set the GCash number.
3. Change `ADMIN_PASSWORD`.
4. Submit a test booking end to end.
5. Submit the sitemap to Google Search Console.

## Acceptance checklist

All verified on this build (tests named are in `tests/`; "browser" means driven
in a real browser).

- [x] Fresh clone + `npm install` + `npm run dev` boots seeded, zero other setup
- [x] Two blocking bookings can never overlap on the venue (`availability.test.ts`)
- [x] Turnover: check-out 12:00 then event 14:00 allowed; 13:00 rejected (`availability.test.ts`)
- [x] A blackout hides the affected packages in /book and greys the calendar (browser, `booking-rules.test.ts`)
- [x] /book never shows a package that is unavailable or too small (browser, `booking-rules.test.ts`)
- [x] Confirming the second competing pending booking is blocked, naming the holder (browser, `booking-rules.test.ts`)
- [x] Overnight Stay Thu → Sun, 15 guests = ₱34,000; deposit ₱17,000 (browser, `pricing.test.ts`)
- [x] Same stay with 18 guests = ₱36,700 (browser, `pricing.test.ts`)
- [x] Editing a package rate does not change existing booking totals (browser, `booking-rules.test.ts`)
- [x] `09184232041` and `+639184232041` store as `+639184232041`; `1234` fails inline (browser, `auth.test.ts`)
- [x] Honeypot-filled and sub-3-second submissions are dropped silently (browser, `forms.test.ts`)
- [x] /admin and every admin action reject requests without a valid session (browser replay, `admin-pages.test.ts`)
- [x] No placeholder review or stat renders in a production build (production server check)
- [x] Whole booking flow works one-handed at 375px (browser)
- [x] Empty database shows designed empty states, not a crash (production server with `SEED_DEMO=0`)

Not verifiable from the build machine: the embedded Google map (that host was
blocked there) and email sending (no Resend key). Lighthouse on the production
homepage, mobile, with placeholder images: performance 97, accessibility 100.
Re-run it once real photos are in.
