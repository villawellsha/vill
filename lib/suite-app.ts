import "server-only";
import pkg from "@/package.json";
import { getDb } from "./db";
import { suiteDb } from "./suite-db";
import { defineNextSuite } from "./suite/next";

// The one suite object for this app (SPEC-07). It holds no data: settings are
// read from the environment on every call, everything else lives in tables.
export const suite = defineNextSuite({
  app: "kpi",
  version: pkg.version,
  db: async () => suiteDb(await getDb()),
});
