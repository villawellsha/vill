import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  // The first test of each file starts an in-memory Postgres (PGlite), which can take a few seconds on a busy machine.
  test: { environment: "node", include: ["tests/**/*.test.ts"], testTimeout: 60000, hookTimeout: 60000 },
  resolve: { alias: { "@": path.resolve(__dirname) } },
});
