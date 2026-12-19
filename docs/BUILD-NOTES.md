# Triple R Rentals — build notes (how this deployment is wired)

Read with `SPEC.md`. Where these notes narrow the spec, the notes win, because they describe what this environment can actually do.

## Where things live
- Code: `/home/user/apps/rentals`, its own git repo. Pushed later to `villawellsha/vill` branch `app/rentals` (the main session does all pushing and deploying).
- Database: Supabase project `wellsha-suite` (ref `zbmqrdiaqgfxupkqzzfd`), schema `rentals`. API URL `https://zbmqrdiaqgfxupkqzzfd.supabase.co`. Publishable key `sb_publishable_x0lxFapAnK29g0hr6sRkyA_1D12wZTt` (public by design; fine in `.env.example`).
- Schema `rentals` is already exposed to the API (`pgrst.db_schemas`), and `anon`, `authenticated`, `service_role`, `app_rentals` have USAGE on it. Each migration must grant table privileges to `authenticated`/`anon` as its policies need; RLS decides rows.
- Other schemas in that project (`hr`, `shop`, `booking`, `stock`, `kpi`, `public`) belong to other live apps. Never read, write or reference them.

## Two ways the server talks to the database
1. **As the signed-in person**: `@supabase/ssr` client with the publishable key and the user's cookie session, `db: { schema: 'rentals' }`. RLS applies. Use this for everything a user does.
2. **Privileged** (webhooks, the scheduled route, multi-table rules that must not be blocked by RLS): a direct Postgres connection through `postgres` (postgres.js, `prepare: false`) using `DATABASE_URL`, role `app_rentals`, which has BYPASSRLS and `search_path = rentals`. Server only. There is **no service-role key** in this environment; do not design anything that needs one.
   - Consequence for SPEC §4 "staff accounts are created by an admin": a person signs up themselves, then an admin changes their role on the users screen. No admin-created auth users, no `auth.admin` calls.
   - Multi-table rules are Postgres functions in schema `rentals` (security definer where a user must trigger them, with explicit role checks inside) or one transaction over the privileged connection.

## Migrations
- Plain SQL files in `supabase/migrations/`, numbered, idempotent where practical, every object schema-qualified `rentals.` (never rely on search_path in DDL). Never `create schema`. Never touch `auth` or `storage` schemas' structure; referencing `auth.users(id)` and calling `auth.uid()` is fine. Storage buckets and their policies are created by SQL insert into `storage.buckets` / policies on `storage.objects`, bucket ids prefixed `rentals-`.
- The main session applies migrations to the hosted project. Agents do not touch the hosted project.

## Local development and tests
- The container cannot reach the hosted database port, and there is no Docker, so no local Supabase stack.
- Tests run against **PGlite** (`@electric-sql/pglite`): a test helper creates roles `anon`, `authenticated`, `service_role`, `app_rentals`, a minimal `auth` schema (`auth.users`, `auth.uid()`, `auth.jwt()` reading `request.jwt.claims`) and a minimal `storage` schema stub, then applies every migration file unchanged. Policy tests `set local role authenticated` and set the claims, then assert what each role can read and write. If a migration cannot run on PGlite unchanged, fix the migration to be portable rather than forking it.
- Pages that need a live Supabase session cannot be exercised end to end here. Keep rules in SQL functions and `lib/` so they are testable without a browser, and say plainly in the report what was not exercised.

## Scheduled route
- `/api/cron`, `Authorization: Bearer $CRON_SECRET`. `vercel.json` schedules it daily (free plan); it is written to be correct at any frequency.

## House rules
- Money in centavos as bigint. Manila dates. No analytics. No personal data in logs.
- Commit with `git add -A && /tmp/claude-0/s/527374729390/scratchpad/commit.sh "message"` from inside the repo. No model names in code or messages. Never push.
- `sleep` in the foreground is blocked; wait with `timeout N bash -c 'until <cond>; do sleep 1; done'`.
- Stop only processes you started, by PID.
- Never read or print `/tmp/claude-0/s/527374729390/scratchpad/supabase/roles.env`.
