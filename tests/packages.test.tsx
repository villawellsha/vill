// SPEC-07 section 8, test 5 (website half) and test 15.
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { advanceSeconds, resetCache } from "./next-cache-fake";
import { BOOK, PACKAGES, SECRET, isSigned, json, setEnv, stubFetch } from "./helpers";

vi.mock("next/cache", () => import("./next-cache-fake"));

import { Pricing } from "@/components/Packages";
import { getLivePackages } from "@/lib/packages";

/** The packages section exactly as the site rendered it before the booking link existed. */
const ORIGINAL = readFileSync("tests/fixtures/packages-section.html", "utf8");

/** The section's markup, without the helper script React adds after a form that posts to a server action. */
async function section(): Promise<string> {
  return renderToStaticMarkup(<Pricing live={await getLivePackages()} />).replace(/<script>[\s\S]*?<\/script>/g, "");
}

beforeEach(() => {
  resetCache();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("standing alone (test 15)", () => {
  test("with SUITE_URL_BOOK unset the section is exactly the original and nothing is requested", async () => {
    setEnv({ SUITE_SECRET: SECRET });
    const calls = stubFetch(() => json(PACKAGES));
    expect(await section()).toBe(ORIGINAL);
    expect(calls).toHaveLength(0);
  });

  test("with SUITE_SECRET unset nothing is requested either", async () => {
    setEnv({ SUITE_URL_BOOK: BOOK });
    const calls = stubFetch(() => json(PACKAGES));
    expect(await section()).toBe(ORIGINAL);
    expect(calls).toHaveLength(0);
  });
});

describe("packages from the booking system (test 5)", () => {
  beforeEach(() => setEnv({ SUITE_SECRET: SECRET, SUITE_URL_BOOK: BOOK }));

  test("a good answer fills the section, with one signed GET", async () => {
    const calls = stubFetch(() => json(PACKAGES));
    const html = await section();
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BOOK}/api/suite/packages`);
    expect(calls[0].method).toBe("GET");
    expect(isSigned(calls[0])).toBe(true);
    expect(calls[0].headers["x-vercel-protection-bypass"]).toBeUndefined();

    expect(html).toContain("Function Room A");
    expect(html).toContain("A private room for family occasions.");
    expect(html).toContain("₱10,000");
    expect(html).toContain("40 to 50 guests");
    expect(html).toContain("Tables and chairs");
    expect(html).toContain("8:00 AM to 2:00 PM");
    expect(html).toContain("4:00 PM to 1:00 AM the next day");
    expect(html).toContain('href="https://book.test/book?package=fra"');
    // The content file's own tiers are replaced, not mixed in.
    expect(html).not.toContain("Venue only");
    expect(html).not.toContain("Three ways to book");
  });

  test('"Ask for today\'s rate" is removed only where a price exists', async () => {
    stubFetch(() => json(PACKAGES));
    const html = await section();
    // Two packages, one with a price: the note appears once, on the one without.
    expect(html.split("Ask for today&#x27;s rate")).toHaveLength(2);
    const priced = html.slice(html.indexOf("Function Room A"), html.indexOf("Overnight stay"));
    expect(priced).not.toContain("Ask for today");
    expect(html).not.toContain("We quote each booking personally");

    resetCache();
    stubFetch(() => json({ packages: [PACKAGES.packages[0]] }));
    expect(await section()).not.toContain("Ask for today");
  });

  test("fields the booking system left empty are hidden, never guessed", async () => {
    stubFetch(() => json({ packages: [PACKAGES.packages[1]] }));
    const html = await section();
    expect(html).toContain("Overnight stay");
    expect(html).not.toMatch(/guests/i);
    expect(html).not.toMatch(/>\s*(null|undefined|NaN)\b/);
    expect(html).not.toContain("<ul class=\"mt-4");
  });

  test("the vercel bypass value is sent when set", async () => {
    vi.stubEnv("SUITE_BYPASS_BOOK", "bypass-value");
    const calls = stubFetch(() => json(PACKAGES));
    await section();
    expect(calls[0].headers["x-vercel-protection-bypass"]).toBe("bypass-value");
  });

  test.each([
    ["the booking system cannot be reached", () => new Error("connect ECONNREFUSED")],
    ["it answers 500", () => json({ error: "boom" }, 500)],
    ["it refuses the signature", () => json({ error: "unauthorized" }, 401)],
    ["it answers with a web page", () => new Response("<html>login</html>", { status: 200 })],
    ["the answer has the wrong shape", () => json({ items: [] })],
    ["it has no active packages", () => json({ packages: [] })],
    ["every package is unusable", () => json({ packages: [{ code: "x" }, { name: "", book_url: "javascript:alert(1)" }] })],
  ])("falls back to the content file when %s and nothing is cached", async (_label, answer) => {
    stubFetch(() => answer());
    expect(await section()).toBe(ORIGINAL);
  });

  test("falls back to the content file when the booking system does not answer in 3 seconds", async () => {
    vi.useFakeTimers();
    try {
      const calls = stubFetch(() => () => new Promise<Response>(() => {}));
      const pending = section();
      await vi.waitFor(() => expect(calls).toHaveLength(1));
      await vi.advanceTimersByTimeAsync(3100);
      expect(await pending).toBe(ORIGINAL);
    } finally {
      vi.useRealTimers();
    }
  });

  test("a cached copy is reused for 10 minutes, then refreshed", async () => {
    const calls = stubFetch(() => json(PACKAGES));
    await section();
    advanceSeconds(599);
    await section();
    expect(calls).toHaveLength(1);
    advanceSeconds(2);
    await section();
    expect(calls).toHaveLength(2);
  });

  test("when the read fails later, the cached copy is shown with an 'as of' note", async () => {
    stubFetch(() => json(PACKAGES));
    const fresh = await section();
    expect(fresh).not.toContain("as of");

    advanceSeconds(3600);
    const realNow = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(realNow + 3600 * 1000);
    stubFetch(() => new Error("down"));
    const stale = await section();
    expect(stale).toContain("₱10,000");
    expect(stale).toMatch(/as of [A-Z][a-z]+ \d{1,2}, \d{1,2}:\d{2} [AP]M/);
  });

  test("a package link that is not http(s) is dropped", async () => {
    stubFetch(() => json({ packages: [{ ...PACKAGES.packages[0], book_url: "javascript:alert(1)" }, PACKAGES.packages[1]] }));
    const html = await section();
    expect(html).not.toContain("javascript:alert");
    expect(html).not.toContain("Function Room A");
    expect(html).toContain("Overnight stay");
  });
});
