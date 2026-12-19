import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import type { Sql } from "@/lib/db/sql";

/**
 * In-memory Postgres for rule and policy tests.
 *
 * It stands in for the hosted project: the four roles, a minimal `auth`
 * schema, a minimal `storage` schema, and an empty schema `rentals` with
 * USAGE granted, exactly as BUILD-NOTES describes. Then every file in
 * supabase/migrations is applied unchanged, in file-name order.
 */

const MIGRATIONS_DIR = fileURLToPath(new URL("../../supabase/migrations/", import.meta.url));

const BOOTSTRAP = /* sql */ `
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role app_rentals nologin bypassrls;

create schema auth;
create table auth.users (
  id uuid primary key default gen_random_uuid(),
  email text unique,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
$$;
create function auth.uid() returns uuid language sql stable as $$
  select nullif(auth.jwt() ->> 'sub', '')::uuid
$$;
grant usage on schema auth to anon, authenticated, service_role, app_rentals;
grant execute on function auth.uid(), auth.jwt() to anon, authenticated, service_role, app_rentals;

create schema storage;
create table storage.buckets (
  id text primary key,
  name text not null unique,
  public boolean not null default false,
  file_size_limit bigint,
  allowed_mime_types text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table storage.objects (
  id uuid primary key default gen_random_uuid(),
  bucket_id text references storage.buckets (id),
  name text not null,
  owner uuid,
  owner_id text,
  metadata jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (bucket_id, name)
);
alter table storage.objects enable row level security;
alter table storage.buckets enable row level security;
create function storage.foldername(name text) returns text[] language sql immutable as $$
  select (string_to_array(name, '/'))[1 : array_length(string_to_array(name, '/'), 1) - 1]
$$;
grant usage on schema storage to anon, authenticated, service_role, app_rentals;
grant all on storage.objects, storage.buckets to anon, authenticated, service_role;
grant execute on function storage.foldername(text) to anon, authenticated, service_role, app_rentals;

create schema rentals;
grant usage on schema rentals to anon, authenticated, service_role, app_rentals;
`;

/** Migrations before this number were applied by the project owner. */
const FIRST_APP_ROLE_MIGRATION = "0008";

/** Give \`app_rentals\` what it has on the hosted project: every object in \`rentals\`, and the right to add more. */
const HAND_OVER = /* sql */ `
grant create on schema rentals to app_rentals;
-- rentals.ensure_profile (0001, security definer) reads auth.users as its owner.
grant select on auth.users to app_rentals;
do $$
declare
  item record;
begin
  for item in
    select c.oid::regclass::text as name, c.relkind
    from pg_class c
    where c.relnamespace = 'rentals'::regnamespace and c.relkind in ('r', 'v', 'S', 'p', 'm')
    order by (c.relkind = 'S')
  loop
    begin
      execute format('alter %s %s owner to app_rentals',
        case item.relkind when 'v' then 'view' when 'S' then 'sequence' when 'm' then 'materialized view' else 'table' end,
        item.name);
    exception when others then
      -- a sequence owned by a column follows its table
      null;
    end;
  end loop;
  for item in
    select p.oid::regprocedure::text as name, p.prokind
    from pg_proc p
    where p.pronamespace = 'rentals'::regnamespace
  loop
    execute format('alter %s %s owner to app_rentals',
      case item.prokind when 'p' then 'procedure' else 'function' end, item.name);
  end loop;
end
$$;
`;

export type Role = "tenant" | "employee" | "caretaker" | "staff" | "admin";
export type HrRole = "none" | "supervisor" | "hr" | "payroll";

/** Who a block of statements runs as. */
export type Actor = { id: string } | "anon" | "app_rentals";

export type Run = <T = Record<string, unknown>>(text: string, params?: unknown[]) => Promise<T[]>;

export type TestDb = {
  pg: PGlite;
  /** Superuser connection, as the migration runner has. */
  sql: Sql;
  /** Create a login the way sign-up does (insert into auth.users), then set its role as the operator would. */
  createUser(email: string, options?: { role?: Role; hrRole?: HrRole; meta?: Record<string, unknown> }): Promise<string>;
  /**
   * Run statements as a signed-in person, as a visitor, or as the privileged
   * app role, inside one transaction. Commits when `fn` resolves, rolls back
   * when it throws.
   */
  as<T>(actor: Actor, fn: (run: Run) => Promise<T>): Promise<T>;
  close(): Promise<void>;
};

export function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith(".sql"))
    .sort();
}

export async function createTestDb(): Promise<TestDb> {
  const pg = new PGlite();
  await pg.exec(BOOTSTRAP);
  let handedOver = false;
  for (const file of migrationFiles()) {
    // From 0008 on, the hosted database is migrated by the app's own role,
    // which owns everything in \`rentals\`. Do the same here, so that a
    // migration needing more rights than that role has fails in tests.
    const asAppRole = file.slice(0, 4) >= FIRST_APP_ROLE_MIGRATION;
    try {
      if (asAppRole && !handedOver) {
        await pg.exec(HAND_OVER);
        handedOver = true;
      }
      // One transaction per file, as scripts/migrate.mjs does.
      await pg.exec("begin");
      if (asAppRole) await pg.exec("set local role app_rentals");
      await pg.exec(readFileSync(MIGRATIONS_DIR + file, "utf8"));
      await pg.exec("commit");
    } catch (error) {
      await pg.exec("rollback").catch(() => {});
      throw new Error(`Migration ${file} failed: ${(error as Error).message}`);
    }
  }

  const run: Run = async <T>(text: string, params: unknown[] = []) => {
    const result = await pg.query<T>(text, params);
    return result.rows;
  };

  let depth = 0;
  const sql: Sql = {
    query: run,
    async tx(fn) {
      if (depth > 0) return fn(sql);
      depth += 1;
      await pg.exec("begin");
      try {
        const result = await fn(sql);
        await pg.exec("commit");
        return result;
      } catch (error) {
        await pg.exec("rollback");
        throw error;
      } finally {
        depth -= 1;
      }
    },
  };

  return {
    pg,
    sql,
    async createUser(email, options = {}) {
      const [user] = await run<{ id: string }>(
        "insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id",
        [email, JSON.stringify(options.meta ?? {})],
      );
      if (options.role || options.hrRole) {
        await run("update rentals.profiles set role = $2, hr_role = $3 where id = $1", [
          user.id,
          options.role ?? "tenant",
          options.hrRole ?? "none",
        ]);
      }
      return user.id;
    },
    async as(actor, fn) {
      await pg.exec("begin");
      try {
        if (actor === "app_rentals") {
          await pg.exec("set local role app_rentals");
        } else if (actor === "anon") {
          await pg.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ role: "anon" })]);
          await pg.exec("set local role anon");
        } else {
          await pg.query("select set_config('request.jwt.claims', $1, true)", [
            JSON.stringify({ sub: actor.id, role: "authenticated" }),
          ]);
          await pg.exec("set local role authenticated");
        }
        const result = await fn(run);
        await pg.exec("commit");
        return result;
      } catch (error) {
        await pg.exec("rollback");
        throw error;
      }
    },
    close: () => pg.close(),
  };
}

/** One login per role, for policy tests. */
export async function createCast(db: TestDb) {
  return {
    tenant: { id: await db.createUser("tenant@example.test") },
    employee: { id: await db.createUser("employee@example.test", { role: "employee" }) },
    caretaker: { id: await db.createUser("caretaker@example.test", { role: "caretaker" }) },
    staff: { id: await db.createUser("staff@example.test", { role: "staff" }) },
    admin: { id: await db.createUser("admin@example.test", { role: "admin" }) },
  };
}

export type Cast = Awaited<ReturnType<typeof createCast>>;
