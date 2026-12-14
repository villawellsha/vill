import type { NextConfig } from "next";

// Every page reads live booking data from Postgres, so the app renders on demand
// (see DECISIONS.md: Cache Components is turned off).
const nextConfig: NextConfig = {
  // Database drivers are loaded from node_modules at run time, not bundled.
  serverExternalPackages: ["pg", "@electric-sql/pglite"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
