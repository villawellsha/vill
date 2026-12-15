# Wellsha website

A single-page website for Wellsha, an event place and Airbnb stay in Novaliches, Quezon City.
Built with Next.js, TypeScript and Tailwind CSS. No database: every word on the site lives in one file.

## How to edit your site

1. Open **`content/site.ts`**. Every headline, paragraph, phone number and link is in this file.
2. Change the words between the `"quotation marks"`. Keep the quotation marks and the comma at the end of the line.
3. Save. Vercel rebuilds the site in about a minute.

- **Hide something:** leave the field empty (`""`). The line, card or section disappears cleanly.
- **Lines starting with `TODO`** are notes for you. They never appear on the site. Replace one with real words and it shows up.
- **Add a photo:** put the file in `public/photos/`, using the same file name as the placeholder it replaces. Then update its `alt` line in `content/site.ts` to describe the real photo.
- **Add a testimonial:** in `content/site.ts`, find `testimonials` and follow the example written just above it.

## Commands

| Command | What it does |
|---|---|
| `npm run dev` | Runs the site on your computer at http://localhost:3000 |
| `npm run build` | Builds the production version |
| `npm run start` | Serves the production build |
| `npm run lint` | Checks the code style |
| `npm run test` | Runs the tests (the booking link and the contact form) |
| `npm run check` | Lint, type-check, tests, build, then the content checks (no `TODO`, no placeholder text, no sample reviews on the built page) |

## Environment variables

See `.env.example`. The site builds and runs with every variable unset; the contact form then shows an honest error with the phone number instead of pretending to send.

## Suite links

The website can be linked to the booking system. The link is optional and is off until both `SUITE_SECRET` and `SUITE_URL_BOOK` are set in Vercel (then redeploy).

| Variable | Purpose |
|---|---|
| `SUITE_SECRET` | Signs every request to the booking system. At least 32 random characters, the same value as on the booking system |
| `SUITE_URL_BOOK` | The booking system's address, for example `https://wellsha-booking.vercel.app` |
| `SUITE_BYPASS_BOOK` | Optional. Sent as `x-vercel-protection-bypass` if the booking system is behind Vercel Authentication |

All three are used on the server only and never reach the visitor's browser. The website has no database and no scheduled job (cron). It calls the booking system, and answers one signed request itself: `GET /api/suite/health` → `{"app":"site","version":"0.1.0","time":"2026-12-15T13:05:00+08:00"}`, which the other apps' status pages use to see that the website is up. An unsigned request gets `401 {"error":"unauthorized"}`.

**What the link does**

- **Packages.** The Packages section shows the active packages from the booking system: name, summary, inclusions, guest limits, time slots, price and a button that opens the booking page. "Ask for today's rate" stays only on a package the booking system has no price for. A copy is kept for 10 minutes, so a price changed in the booking system shows on the site within about 10 minutes, with no redeploy. Prices and guest limits are never typed into `content/site.ts`; only the words around them are (the `booking` block).
- **Is your date open?** The visitor picks a date. The website's server asks the booking system and lists each package as available (with a link to book that date) or not available. The label says "Not available" rather than "taken", because the booking system also answers "not free" for a date that is past or too far ahead.
- **Contact form.** After the spam checks, the enquiry goes to the booking system, then to the Google Sheet if `SHEET_WEBHOOK_URL` is set. The visitor sees the thank-you if either one accepted it, and the honest error with the phone number if both failed or neither is set up. With the link on, the form also asks two optional questions (preferred date, number of guests); the sheet receives them as `preferredDate` and `guests`, which the Apps Script ignores unless you add columns for them.

**When the booking system is down**

- Packages: the last copy stays on the page, with a small "as of" time. If there has never been a copy, the section shows the cards from `content/site.ts`, exactly as without the link.
- Date check: a calm line asks the visitor to send the date through the form instead. Nothing else on the page is affected.
- Contact form: the enquiry still goes to the sheet. Requests to the booking system give up after 3 seconds.

**What is sent and received** (all signed as SPEC-07 section 4.1 describes, caller `site`)

| Request | Answer the website expects |
|---|---|
| `GET /api/suite/packages` | `{"packages":[{"code","name","group","summary","inclusions":[],"min_guests","max_guests","price_text","slots":[{"label","start","end","ends_next_day"}],"book_url"}]}` |
| `GET /api/suite/availability?date=YYYY-MM-DD` | `{"date","packages":[{"code","name","available","book_url"}]}` |
| `POST /api/suite/enquiries` with `{"name","mobile","occasion","preferred_date","guests","message"}` | any 2xx (the booking system answers `201 {"ok":true}`) |

`mobile` is sent without spaces (`09XXXXXXXXX` or `+639XXXXXXXXX`), `occasion` is `""` when none was picked, and `preferred_date` and `guests` are `null` when left empty. A package without a `code`, a `name` or an http(s) `book_url` is left out; any other empty field is simply hidden. `group` is not used yet.

The signing code in `lib/suite/` is copied unchanged from the shared suite kit; fix it there, not here.
