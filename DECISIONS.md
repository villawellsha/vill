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
