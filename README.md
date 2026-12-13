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
| `npm run check` | Lint, type-check, build, then the content checks (no `TODO`, no placeholder text, no sample reviews on the built page) |

## Environment variables

See `.env.example`. The site builds and runs with both unset; the contact form then shows an honest error with the phone number instead of pretending to send.
