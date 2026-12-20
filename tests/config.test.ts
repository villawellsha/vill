import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import nextConfig from "../next.config";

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

  // Build step 24, the deployment check. None of this deploys anything: it reads the files a deployment uses.

  it("every environment variable the code reads is named in .env.example", () => {
    const files = execFileSync("git", ["ls-files", "app", "lib", "components", "proxy.ts", "next.config.ts", "scripts"], { cwd: new URL("..", import.meta.url), encoding: "utf8" }).split("\n").filter((file) => /\.(ts|tsx|mjs)$/.test(file));
    const read_ = new Set<string>();
    for (const file of files) for (const match of read(file).matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) read_.add(match[1]);
    const example = read(".env.example");
    // Set by the platform or by Node itself, not by the operator.
    const given = ["NODE_ENV", "VERCEL_ENV", "VERCEL_URL", "VERCEL", "CI"];
    for (const name of [...read_].filter((name) => !given.includes(name))) expect(example, name).toMatch(new RegExp(`^${name}=`, "m"));
    expect(read_.has("SUPABASE_SERVICE_ROLE_KEY")).toBe(false);
  });

  it("the deployment build applies the migrations and then builds; the app has no analytics, tracking or UI-kit package", () => {
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string>; dependencies: Record<string, string>; devDependencies: Record<string, string> };
    expect(pkg.scripts["vercel-build"]).toBe("node scripts/migrate.mjs && next build");
    const names = [...Object.keys(pkg.dependencies), ...Object.keys(pkg.devDependencies)];
    expect(names.filter((name) => /analytics|gtag|segment|sentry|posthog|mixpanel|hotjar|pixel|speed-insights|radix|shadcn|mui|chakra|antd|bootstrap/i.test(name))).toEqual([]);
  });

  it("no file in the repository holds a secret key or a database password", () => {
    const files = execFileSync("git", ["ls-files"], { cwd: new URL("..", import.meta.url), encoding: "utf8" }).split("\n").filter((file) => file !== "" && !/\.(ico|png|jpg|jpeg|webp|woff2?)$/.test(file) && file !== "package-lock.json");
    const secret = /sb_secret_[A-Za-z0-9_-]{8,}|sk_(live|test)_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{16,}|re_[A-Za-z0-9]{20,}|postgres(ql)?:\/\/[^\s:@/]+:[^\s@/]{6,}@(?!localhost|127\.0\.0\.1|HOST|host)|eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}\./;
    for (const file of files) expect(secret.test(read(file)), file).toBe(false);
  });

  it("every page is sent with the headers that stop framing, type guessing and leaking addresses; HR and staff pages are never stored or indexed", async () => {
    const rules = await nextConfig.headers!();
    const of = (source: string) => Object.fromEntries((rules.find((rule) => rule.source === source)?.headers ?? []).map((header) => [header.key, header.value]));
    expect(of("/:path*")).toEqual({
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Content-Security-Policy": "frame-ancestors 'none'",
      "Referrer-Policy": "strict-origin-when-cross-origin",
      "Permissions-Policy": "geolocation=(self), microphone=()",
    });
    for (const source of ["/admin/hr", "/admin/hr/:path*", "/staff", "/staff/:path*"]) {
      expect(of(source), source).toEqual({ "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" });
    }
    expect(nextConfig.poweredByHeader).toBe(false);
  });
});
