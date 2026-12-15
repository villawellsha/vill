// The shop's side of the suite kit that needs neither Next nor the database
// singleton, so the order rules and the tests can use it.
import { writeTx, type Db } from "./db-core";
import { readSuiteConfig } from "./suite/config";
import type { SuiteDb, SuiteRuntime } from "./suite/types";

/**
 * The app's Db behind the kit's interface. Every kit transaction starts with
 * the app's advisory lock; nested inside a transaction it reuses that one.
 */
export function suiteDb(db: Db): SuiteDb {
  return { all: db.all, get: db.get, run: db.run, tx: (fn) => writeTx(db, (t) => fn(suiteDb(t))) };
}

/** Suite settings from the environment, read on every call. Holds secrets: never log it. */
export function shopRuntime(env: Record<string, string | undefined> = process.env): SuiteRuntime {
  return { config: readSuiteConfig("shop", env) };
}

/** True when the link to the inventory app is switched on (SUITE_URL_STOCK is set). */
export const stockLinkOn = (rt: SuiteRuntime): boolean => rt.config.urls.stock !== null;
