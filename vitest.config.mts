import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      // Next supplies "server-only" itself; outside Next it is an empty module.
      "server-only": path.resolve(import.meta.dirname, "tests/stubs/empty.ts"),
      "@": import.meta.dirname,
    },
  },
  test: { environment: "node", include: ["tests/**/*.test.{ts,tsx}"] },
});
