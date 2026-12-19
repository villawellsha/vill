import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

describe("deployment files", () => {
  it("vercel.json runs /api/cron once a day in sin1", () => {
    const config = JSON.parse(read("vercel.json")) as {
      regions: string[];
      crons: { path: string; schedule: string }[];
    };
    expect(config.regions).toEqual(["sin1"]);
    expect(config.crons).toHaveLength(1);
    expect(config.crons[0].path).toBe("/api/cron");
    // minute hour * * *  → exactly once a day
    expect(config.crons[0].schedule).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/);
  });

  it(".env.example names every variable the app reads and no service-role key", () => {
    const example = read(".env.example");
    for (const name of [
      "NEXT_PUBLIC_SUPABASE_URL",
      "NEXT_PUBLIC_SUPABASE_ANON_KEY",
      "NEXT_PUBLIC_SITE_URL",
      "DATABASE_URL",
      "CRON_SECRET",
      "EMAIL_API_KEY",
      "EMAIL_FROM",
      "PAYMENT_PROVIDER",
      "PAYMENT_SECRET_KEY",
      "PAYMENT_WEBHOOK_SECRET",
    ]) {
      expect(example).toMatch(new RegExp(`^${name}=`, "m"));
    }
    expect(example).not.toMatch(/^SUPABASE_SERVICE_ROLE_KEY=/m);
  });
});
