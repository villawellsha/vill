import fs from "node:fs";
import path from "node:path";
import type { Db } from "./db-core";

export type OpenDb = Db & { close(): Promise<void> };

export const localDataDir = () => path.join(process.cwd(), "data", "pg");

/** postgres.js when DATABASE_URL is set, otherwise PGlite persisted in data/pg/. */
export async function openFromEnv(): Promise<OpenDb> {
  const url = process.env.DATABASE_URL;
  if (url) return (await import("./db-postgres")).openPostgres(url);
  const dir = localDataDir();
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  return (await import("./db-pglite")).openPglite(dir);
}
