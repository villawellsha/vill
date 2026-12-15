import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { environment: "node", testTimeout: 60_000, hookTimeout: 120_000, include: ["tests/**/*.test.ts", "lib/suite/tests/**/*.test.ts"] },
  resolve: { alias: { "@": path.resolve(import.meta.dirname) } },
});
