import type { NextConfig } from "next";

// Every page reads live booking data from SQLite, so the app renders on demand
// (see DECISIONS.md: Cache Components is turned off).
const nextConfig: NextConfig = {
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
