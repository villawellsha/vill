import "server-only";
import pkg from "@/package.json";
import { getDb } from "./db";
import { defineNextSuite } from "./suite/next";
import { SUITE_APP, suiteDb } from "./suite-link";

/** The one suite object of this app (SPEC-07). It holds no data. */
export const suite = defineNextSuite({
  app: SUITE_APP,
  version: pkg.version,
  db: async () => suiteDb(await getDb()),
});
