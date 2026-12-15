import path from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: { environment: "node", include: ["tests/**/*.test.ts", "lib/suite/tests/**/*.test.ts"], setupFiles: ["tests/setup.ts"], testTimeout: 60000, hookTimeout: 60000 },
  resolve: {
    alias: {
      // "server-only" throws outside a Next.js server bundle; tests load an empty stand-in.
      "server-only": path.resolve(import.meta.dirname, "tests/stubs/server-only.ts"),
      "@": path.resolve(import.meta.dirname),
    },
  },
});
