import { transaction, type Db } from "./db-core";
import type { SuiteDb } from "./suite/types";

/**
 * This app's Db behind the suite kit's SuiteDb interface. The only thing it
 * adds: every kit transaction goes through `transaction`, so it starts with
 * the app's advisory lock like every other writer here. Nested inside a
 * transaction that is already open, it reuses that one.
 */
export function suiteDb(db: Db): SuiteDb {
  return {
    all: (sql, params) => db.all(sql, params),
    get: (sql, params) => db.get(sql, params),
    run: (sql, params) => db.run(sql, params),
    tx: (fn) => transaction(db, (t) => fn(suiteDb(t))),
  };
}
