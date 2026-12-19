import "server-only";

import postgres from "postgres";
import { serverEnv } from "@/lib/env";
import type { Sql } from "./sql";

/**
 * Privileged connection: role `app_rentals`, which bypasses Row Level Security.
 *
 * Use it only where the rule itself is the permission check: webhooks, the
 * scheduled route, notify(), and multi-table rules. Everything a person does
 * on a screen goes through the Supabase server client instead.
 *
 * `prepare: false` because the connection goes through Supabase's transaction
 * pooler, which does not keep prepared statements.
 */
type Client = ReturnType<typeof postgres>;

const globalForDb = globalThis as unknown as { __rentalsSql?: Client };

export class DatabaseNotConfiguredError extends Error {
  constructor() {
    super("The database connection is not configured: set DATABASE_URL.");
    this.name = "DatabaseNotConfiguredError";
  }
}

export function privilegedConfigured(): boolean {
  return serverEnv().databaseUrl !== null;
}

function client(): Client {
  const { databaseUrl } = serverEnv();
  if (!databaseUrl) throw new DatabaseNotConfiguredError();
  globalForDb.__rentalsSql ??= postgres(databaseUrl, {
    prepare: false,
    max: 3,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
  });
  return globalForDb.__rentalsSql;
}

type Runner = { unsafe: Client["unsafe"] };

function wrap(runner: Runner, begin: Sql["tx"]): Sql {
  return {
    async query<T>(text: string, params: unknown[] = []) {
      const rows = await runner.unsafe(text, params as never[]);
      return rows as unknown as T[];
    },
    tx: begin,
  };
}

export function privilegedSql(): Sql {
  const sql = client();
  return wrap(sql, async <T>(fn: (inner: Sql) => Promise<T>) => {
    const result = await sql.begin(async (tx) => {
      const inner: Sql = wrap(tx, (nested) => nested(inner));
      return fn(inner);
    });
    return result as T;
  });
}
