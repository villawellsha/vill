import "server-only";
import pkg from "@/package.json";
import { getDb } from "./db";
import { writeTx, type Db } from "./db-core";
import { defineNextSuite } from "./suite/next";
import type { SuiteDb } from "./suite/types";

// The booking system's side of the suite (SPEC-07). The kit in lib/suite is a
// copy of /apps/suite-kit and is never edited here.

/** The app's Db behind the kit's interface: every kit transaction takes the app's write lock first. */
export function suiteDb(db: Db): SuiteDb {
  return { all: db.all, get: db.get, run: db.run, tx: (fn) => writeTx(db, (t) => fn(suiteDb(t))) };
}

export const suite = defineNextSuite({
  app: "book",
  version: pkg.version,
  db: async () => suiteDb(await getDb()),
});
