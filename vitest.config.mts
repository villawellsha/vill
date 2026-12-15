import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts", "lib/suite/tests/**/*.test.ts"],
    // Each test file starts its own in-memory Postgres (PGlite), which takes a couple of seconds.
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // Tests hold made-up data only, so full database error messages are safe here.
    env: { HRIS_DB_DEBUG: "1" },
  },
  resolve: { alias: { "@": path.resolve(__dirname) } },
});
