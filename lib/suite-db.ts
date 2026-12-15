import { writeTx, type Db } from "./db-core";
import type { SuiteDb } from "./suite/types";

/**
 * The app's Db behind the kit's SuiteDb interface. Its only job is to make
 * every kit transaction start with the app's advisory lock (writers take turns).
 */
export function suiteDb(db: Db): SuiteDb {
  return { all: db.all, get: db.get, run: db.run, tx: (fn) => writeTx(db, (t) => fn(suiteDb(t))) };
}
