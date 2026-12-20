# Browser checks

`smoke.spec.js` opens the built site in a browser at 360 px and checks what a visitor meets:
no sideways scroll, one main heading, no serious accessibility problem (axe, WCAG 2.1 A and AA),
the skip link, labelled fields, the consent box, the privacy notice link, that every private area
sends a visitor to sign in, real 404s, that the scheduled route and the webhook refuse a caller
with no secret, and that no page loads anything from another site. It needs no database and no
sign-in service.

Playwright is not a dependency of this project. Run the checks with a Playwright that is already
installed (the spec imports `playwright/test`):

```
npm run build && npm start            # in one terminal
E2E_BASE_URL=http://localhost:3000 npx playwright test -c e2e/playwright.config.mjs
```

## What is not here

The eight stories of SPEC §10 (visitor to lease, online booking, paying rent, an unpaid
reservation, move-out, the caretaker of another property, the HR month, the same figures on three
screens) need a person to sign in, which needs a Supabase project the tests may write to. There
is none for this purpose, and the hosted project is never used for tests. Each story is proved at
the level of the database functions the screens call; the README lists the test file for each.
Before real tenants use the site, walk the eight stories by hand on a preview deployment.
