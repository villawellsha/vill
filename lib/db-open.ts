// Chooses the database from the environment. Shared by the server (lib/db.ts)
// and the command-line scripts. Never log DATABASE_URL.
import fs from "node:fs";
import path from "node:path";
import { schemaName } from "./db-core";
import type { OpenDb } from "./db-pglite";

export type Opened = OpenDb & { schema: string; remote: boolean; where: string };

export const pgliteDir = () => process.env.PGLITE_DIR || path.join(process.cwd(), "data", "pg");

export async function openFromEnv(): Promise<Opened> {
  const schema = schemaName();
  const url = process.env.DATABASE_URL;
  if (url) {
    const { openPostgres } = await import("./db-postgres");
    return { ...openPostgres(url, schema), schema, remote: true, where: `hosted Postgres, schema "${schema}"` };
  }
  const dir = pgliteDir();
  fs.mkdirSync(dir, { recursive: true });
  const { openPglite } = await import("./db-pglite");
  return { ...(await openPglite(schema, dir)), schema, remote: false, where: `local PGlite in ${dir}, schema "${schema}"` };
}
