// The join between this app's data layer and the suite kit (lib/suite/).
// No Next imports here, so rule modules and tests can use it.
import { transaction, type Db } from "./db-core";
import { readSuiteConfig, neighbours } from "./suite/config";
import type { SuiteDb, SuiteRuntime } from "./suite/types";

export const SUITE_APP = "stock" as const;

const inner = new WeakMap<SuiteDb, Db>();

/**
 * The app's Db behind the kit's SuiteDb interface. Every kit transaction
 * starts with the app's advisory lock, like every other write here.
 */
export function suiteDb(db: Db): SuiteDb {
  const wrapped: SuiteDb = {
    all: (sql, params) => db.all(sql, params),
    get: (sql, params) => db.get(sql, params),
    run: (sql, params) => db.run(sql, params),
    tx: (fn) => transaction(db, (t) => fn(suiteDb(t))),
  };
  inner.set(wrapped, db);
  return wrapped;
}

/** The app's Db behind a SuiteDb made by suiteDb (an event handler gets its transaction this way). */
export function appDb(db: SuiteDb): Db {
  const found = inner.get(db);
  if (found) return found;
  // A SuiteDb from somewhere else (a test): same four methods, no schema scripts.
  return { all: db.all, get: db.get, run: db.run, tx: (fn) => db.tx((t) => fn(appDb(t))), script: async () => { throw new Error("script() is not available here."); } };
}

/** Settings read from the environment on every call; nothing is remembered. */
export function suiteRuntime(env: Record<string, string | undefined> = process.env): SuiteRuntime {
  return { config: readSuiteConfig(SUITE_APP, env) };
}

/** True when at least one neighbour has an address: otherwise there is nothing to deliver or ask. */
export function anyLink(rt: SuiteRuntime = suiteRuntime()): boolean {
  return neighbours(rt.config).length > 0;
}

/** This app's own public address for links given to neighbours, without a trailing slash. */
export function ownUrl(rt: SuiteRuntime, fallbackOrigin: string): string {
  return rt.config.urls[SUITE_APP] ?? fallbackOrigin;
}
