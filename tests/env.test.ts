import { afterEach, describe, expect, it, vi } from "vitest";
import { DB_SCHEMA, publicEnv, serverEnv, supabaseConfigured } from "@/lib/env";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("environment", () => {
  it("pins the database schema to rentals", () => {
    expect(DB_SCHEMA).toBe("rentals");
  });

  it("reports Supabase as not configured when the public variables are missing", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "");
    expect(supabaseConfigured()).toBe(false);
    expect(() => publicEnv()).toThrow(/NEXT_PUBLIC_SUPABASE_URL/);
  });

  it("reads the public variables and strips a trailing slash from the site address", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "sb_publishable_test");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://rentals.example/");
    expect(supabaseConfigured()).toBe(true);
    expect(publicEnv()).toEqual({
      supabaseUrl: "https://example.supabase.co",
      supabaseKey: "sb_publishable_test",
      siteUrl: "https://rentals.example",
    });
  });

  it("falls back to localhost for the site address", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "k");
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    expect(publicEnv().siteUrl).toBe("http://localhost:3000");
  });

  it("treats empty server variables as unset", () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("CRON_SECRET", "  ");
    vi.stubEnv("EMAIL_API_KEY", "");
    vi.stubEnv("EMAIL_FROM", "");
    vi.stubEnv("PAYMENT_PROVIDER", "");
    vi.stubEnv("PAYMENT_SECRET_KEY", " ");
    vi.stubEnv("PAYMENT_WEBHOOK_SECRET", "");
    expect(serverEnv()).toEqual({
      databaseUrl: null,
      cronSecret: null,
      emailApiKey: null,
      emailFrom: null,
      paymentProvider: null,
      paymentSecretKey: null,
      paymentWebhookSecret: null,
    });
  });
});
