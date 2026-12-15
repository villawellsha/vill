// SPEC-07 section 4.5 and SUITE-CONTRACT "Every app": the website answers a
// signed health check, so the other apps' status pages can see it is up.
import { createHmac } from "node:crypto";
import { afterEach, describe, expect, test, vi } from "vitest";
import { SECRET } from "./helpers";
import { GET } from "@/app/api/suite/health/route";

const URL_PATH = "/api/suite/health";

function request(headers: Record<string, string> = {}): Request {
  return new Request(`https://site.test${URL_PATH}`, { headers });
}

function signed(caller: string, secret = SECRET, at = Math.floor(Date.now() / 1000)): Record<string, string> {
  const signature = createHmac("sha256", secret).update(`${at}\nGET\n${URL_PATH}\n`).digest("hex");
  return { "x-suite-app": caller, "x-suite-timestamp": String(at), "x-suite-signature": signature };
}

afterEach(() => vi.unstubAllEnvs());

describe("GET /api/suite/health", () => {
  test("a correctly signed suite app gets the app name, version and Manila time", async () => {
    vi.stubEnv("SUITE_SECRET", SECRET);
    const response = await GET(request(signed("book")));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["app", "time", "version"]);
    expect(body.app).toBe("site");
    expect(body.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(body.time).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+08:00$/);
  });

  test("no signature, a wrong secret, a stale timestamp or an unknown caller gets 401 and nothing else", async () => {
    vi.stubEnv("SUITE_SECRET", SECRET);
    const old = Math.floor(Date.now() / 1000) - 6 * 60;
    for (const headers of [{}, signed("book", "another-secret-another-secret-123456"), signed("book", SECRET, old), signed("stranger")]) {
      const response = await GET(request(headers));
      expect(response.status).toBe(401);
      expect(await response.json()).toEqual({ error: "unauthorized" });
    }
  });

  test("with SUITE_SECRET unset every request is refused", async () => {
    vi.stubEnv("SUITE_SECRET", "");
    expect((await GET(request(signed("book")))).status).toBe(401);
  });
});
