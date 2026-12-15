import "server-only";
import pkg from "@/package.json";
import { getDb } from "./db";
import { defineNextSuite } from "./suite/next";
import { suiteDb } from "./suite-db";

/** This app's handle on the suite kit (SPEC-07). Server only: its settings are secrets. */
export const suite = defineNextSuite({
  app: "hr",
  version: pkg.version,
  db: async () => suiteDb(await getDb()),
});
