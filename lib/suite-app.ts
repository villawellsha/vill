import "server-only";
import pkg from "@/package.json";
import { getDb } from "./db";
import { suiteDb } from "./suite-core";
import { defineNextSuite } from "./suite/next";

/** The one suite object of this app (SPEC-07). It holds no data. */
export const suite = defineNextSuite({
  app: "shop",
  version: pkg.version,
  db: async () => suiteDb(await getDb()),
});
