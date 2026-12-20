// Browser checks (SPEC §8.2, §10). Playwright is not a dependency of this
// project: run it with a Playwright that is already installed, for example
//   E2E_BASE_URL=http://localhost:3000 npx playwright test -c e2e/playwright.config.mjs
// against `npm run build && npm start`. See e2e/README.md for what each file needs.
const config = {
  testDir: ".",
  testMatch: "*.spec.js",
  timeout: 30_000,
  workers: 1,
  reporter: "list",
  outputDir: "test-results",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000",
    // SPEC §6.7: every screen works at 360 px wide.
    viewport: { width: 360, height: 740 },
  },
};

export default config;
