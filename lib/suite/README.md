# lib/suite

Copied unchanged from the shared suite kit (SPEC-07): `config.ts`, `crypto.ts`, `signing.ts`,
`fetch.ts`, `types.ts`, `guard.ts`, `http.ts`. Do not edit these files here; a fix goes into the kit and is copied again
to every app.

The website has no database, so the kit's outbox, inbox, cache, session and route files are not
copied. The website signs requests to the booking system (`lib/booking.ts`) and answers the signed health
check (`app/api/suite/health/route.ts`).
