# Decisions

Choices made where the spec left room, or where the environment forced one.
Newest at the bottom.

1. **Fresh, standalone project.** A different Villa Wellsha site is already live
   at villa-wellsha.vercel.app on Supabase, with its own data model (separate
   rooms, add-ons, billing). This build follows SPEC.md as written (one venue,
   SQLite) and does not read, change or deploy over that site or its database.
2. **Cache Components is off.** `create-next-app` for Next.js 16.5 turns on
   `cacheComponents` and `partialPrefetching`. Every page here reads live
   booking data from SQLite, so both are removed and DB-backed routes render on
   demand (`dynamic = "force-dynamic"`).
3. **`proxy.ts`, not `middleware.ts`.** Next.js 16 renamed the middleware file
   convention to proxy. The spec's "enforce in middleware" is implemented in
   `proxy.ts`; every admin server action also checks the session itself.
4. **shadcn/ui components are hand-added.** The shadcn CLI could not reach its
   registry from the build machine. `components/ui/*` follow the shadcn source
   conventions (cva variants, `cn()`, CSS-variable tokens) and `components.json`
   is present, so `npx shadcn add …` works later.
5. **Two supporting tables beyond the spec's data model:** `rate_hits` (login,
   form and booking rate limits, so limits survive restarts) and `meta` (marks
   first-boot seeding as done, so an emptied database is not re-seeded).
6. **`SEED_DEMO=0`** boots a schema-only database, used to verify empty states.
7. **Placeholder honesty goes further than reviews and stats.** A setting
   `rates_are_placeholder` (on by default) labels public prices as sample rates
   until the owner switches it off in /admin/settings. Seeded inclusions the
   owner has not confirmed are prefixed "[Sample]". Seeded FAQ answers state no
   invented facts (no made-up capacity, parking count or curfew hour).
8. **Seed order.** Step 1 seeds everything except bookings; the 18 bookings are
   seeded in step 2 because their prices come from the pricing engine.
9. **The "stay followed by a same-day event that only fits because of the
   buffer" seed** is covered by two confirmed pairs, because no seeded event
   package starts at 14:00: (a) Corporate Half-Day ends 12:00 and the Overnight
   Stay checks in at 14:00 the same day, exactly the 2-hour buffer; (b) that stay
   checks out at 12:00 and an Evening Event starts at 18:00 the same day. The
   literal 12:00 → 14:00 allowed / 13:00 rejected case is proven in
   `tests/availability.test.ts`.
10. **Seed dates are relative to first boot.** One booking is seeded as
    completed (3 days ago) and one as ongoing (today) so every status appears;
    the other 16 fall within the next 6 weeks.
11. **Manual admin bookings may be in the past** (to record what happened) and
    are refused on any conflict whether saved as pending or confirmed. With a
    price override, `total` is the override, `deposit_due` is recomputed from
    it, and the computed `subtotal`/`extra_pax_total` are kept for reference.
12. **A blackout is checked against blocking bookings by plain overlap** (no
    buffer), matching "a blackout blocks exactly its own interval".
13. **Calendar greying for stays** marks a date unavailable when a one-night
    stay checking in that date is not possible.
14. **Zero-setup development login.** Outside production, a missing
    `ADMIN_PASSWORD` falls back to `villa-admin` (shown on the login page) and a
    missing `SESSION_SECRET` to a fixed dev value. In production both must be
    set or nobody can sign in. Sessions last 12 hours.
15. **Unauthenticated non-GET requests to /admin get a 401** from the proxy
    rather than a redirect; server actions also call `requireAdmin()`.
16. **Commits for steps 4–6.** The homepage's contact section needs the contact
    form, so the form component, its server action and the email notifier land
    in the step 4 commit; step 6 adds the consultation and quote pages and the
    tests for the spam protection.
17. **Consultation and quote forms have their own pages** (`/consultation`,
    `/quote`), linked from the "Ways to book" tiers.
18. **Booking flow state.** Kind, dates, guest count and package are in the URL
    (shareable, back-button safe, works without JavaScript through step ③).
    Name, mobile, email and requests are deliberately NOT put in the URL (URLs
    end up in history and server logs); they are held in the browser tab
    (sessionStorage) between the details and review steps.
19. **Spam protection.** The render time is carried in an HMAC-signed token, so
    a bot cannot fake "I waited 3 seconds". Honeypot or too-fast submissions get
    the normal thank-you and are not saved. Form limit: 5 per 10 minutes per
    IP; booking requests: 5 per hour per IP. The honeypot/3-second rule applies
    to the three forms, not to the booking flow (which takes far longer and is
    rate-limited).
20. **Confirmation page privacy.** Booking codes are sequential, so
    `/confirmation/[code]` shows only the guest's first name and no contact
    details, and is excluded from search engines.
21. **If the GCash number is still the "set me" placeholder**, the confirmation
    page does not print it; it says the number will be sent on confirmation.
22. **Production hides "Placeholder: …" passages** in the about and location
    copy, in addition to placeholder reviews and stats. Placeholder images stay
    visible (they are labelled as placeholders inside the image).
23. **Admin forms keep what was typed.** React resets a form after a server
    action, so admin actions echo the submitted values back and the form
    re-fills them when a save is refused.
24. **Converting an inquiry to a booking** marks the inquiry as won and appends
    "Converted to booking CODE." to its notes.
25. **"This month's booked days"** counts distinct dates touched by blocking
    bookings, including a stay's check-out day.
26. **Admin calendar** hides declined and cancelled bookings and shows completed
    ones in grey. Multi-day stays and blackouts appear on every day they touch.
    Below 1024px the grid scrolls inside its own box and a day-by-day list sits
    underneath.
27. **A package that has bookings cannot be deleted**, only deactivated, so
    existing bookings keep their package.
28. **Not built in v1:** reordering gallery images, and editing or deleting a
    recorded payment (record a correcting payment instead).
29. **Design direction: Garden Estate** (owner's pick, option A of three):
    deep garden green, soft leaf-white, one brass accent; Fraunces for headings,
    Figtree for text. Applied through the tokens in `app/globals.css` and the
    two fonts in `app/layout.tsx`; no colour is hard-coded in components.
30. **Storage moved from SQLite to Postgres** because the owner chose Vercel
    (launch option b), which has no persistent disk. Production uses `pg` with
    `DATABASE_URL`; it sends only unnamed statements and keeps a pool of 3, so
    it works through Supabase's transaction pooler. All SQL still lives in
    `lib/repo/*` behind the `lib/db.ts` singleton; everything that reads data
    is now `async`. Column types are unchanged (flags stay 0/1 integers, dates
    stay Manila-local text) so the rules and types did not change.
31. **Local development and tests run on PGlite** (Postgres compiled to
    WebAssembly) so `npm run dev` and `npm test` still need no database
    install and run the same SQL as production. Files live in `./data/pg`;
    tests use an in-memory database per test file.
32. **One venue-wide advisory lock** (`pg_advisory_xact_lock`) is taken at the
    start of every `tx()`. It replaces SQLite's `BEGIN IMMEDIATE`: availability
    check + write cannot interleave with another writer, so two overlapping
    bookings can never both be confirmed. One lock is enough for one venue.
33. **`SEED_DEMO` has three modes:** unset/`1` full demo data, `base` only
    settings, packages and content (for the real site: no demo bookings,
    inquiries, reviews or blackouts), `0` nothing. Schema and seed run once in
    a single locked transaction, so concurrent cold starts cannot seed twice.
34. **Booking search is `ILIKE`** to keep SQLite's case-insensitive matching.

35. **Stock photography (owner's request).** The owner asked for stock images to showcase the activities, which overrides the earlier "no stock" default. Photos come from Unsplash, live in `public/images/stock/`, and carry an "Illustrative photo" label wherever they render; the gallery and footer say plainly they are not photos of the villa. The label disappears for any image the owner uploads from elsewhere.
36. **Hotel-chain look (owner's request: "as if designed by Hilton").** Taken as a style brief, not a brand to copy: navy and white, one teal action colour, sans-serif headings (Manrope) with Source Sans 3 body, a booking bar in the hero, photo-led cards. No Hilton name, logo or artwork is used. This replaces the Garden Estate palette of decision 29.
37. **Headline.** "Stay grand. Celebrate bigger." is the owner's own tagline, read from their existing site's settings.
38. **Launch target.** The owner chose GitHub + Vercel. The only repository this session can push to is `villawellsha/vill` (the static landing page), so the app goes on its own branch `booking-app` there, and deploys as its own Vercel project, leaving the landing page and the existing `villa-wellsha` project untouched. Data lives in the owner's existing Supabase database in a separate schema `vw_booking`, reached by a dedicated role that has no rights on the existing tables. Production is seeded with `SEED_DEMO=base`: packages, content and settings, no demo bookings, inquiries or reviews.
39. **Hero copy rewritten on Ogilvy's rules (owner's request).** Positioning: a private venue for families and teams who do not want to share. One promise: the whole villa to yourselves. The headline now carries the brand name and that promise in 11 plain words; the body gives facts already true of the product (one booking at a time, the occasions, total and deposit shown first, reply within 24 hours). The owner's tagline moves to the line above the headline.
