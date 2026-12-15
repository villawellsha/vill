import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/db-core";
import { createEnquiry } from "@/lib/enquiries";
import { seed } from "@/lib/seed";
import { readSuiteConfig } from "@/lib/suite/config";
import { drainOutbox } from "@/lib/suite/outbox";
import { defineSuite } from "@/lib/suite/suite";
import { readOnLeave, readStaffNames, readSuppliesUsed } from "@/lib/suite-reads";
import { emptyDb } from "./helpers";
import { everything, json, outbox, signedRequest, stubFetch, SUITE_SECRET, SUITE_URLS, suiteEnv } from "./suite-helpers";

// SPEC-07 section 3 and the acceptance checklist: no event and no integration
// response from the booking system contains a guest's name, mobile, email or
// payment reference. Proved on the full sample data: 18 bookings in every
// state, their payments, and enquiries.

let db: Db;
vi.mock("server-only", () => ({}));
vi.mock("@/lib/db", () => ({ getDb: async () => db }));

const NOW = new Date("2026-12-15T02:00:00Z");

/** Every key the booking system may ever put in an answer or an event. A new key must be added here on purpose. */
const ALLOWED_KEYS = new Set([
  // packages and availability
  "packages", "code", "name", "group", "summary", "inclusions", "min_guests", "max_guests", "price_text", "slots", "label", "start", "end", "ends_next_day", "book_url",
  "date", "available",
  // kpi and summary
  "week", "complete", "values", "revenue", "cash_collected", "enquiries", "reservations", "confirmed", "bookings_held", "weekend_slots_pct", "cancellations", "overdue_balances", "line",
  // health, enquiry receipt, errors
  "app", "version", "time", "ok", "error", "reason",
  // events
  "event_id", "source", "type", "created_at", "payload", "package", "guests", "status",
]);

beforeEach(async () => {
  suiteEnv();
  vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
  db = await emptyDb();
  await seed(db, NOW); // with SUITE_URL_STOCK set, so every confirmation, cancellation and completion queues its event
  await createEnquiry(db, { name: "Corazon Enquirer", mobile: "0998 765 4321", occasion: "Debut", preferred_date: "2026-12-27", guests: 45, message: "Please call me after six, ask for Cora." }, NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

/** Everything personal in the database, as the strings that must never leave it. */
async function secrets(): Promise<string[]> {
  const bookings = await db.all<{ customer_name: string; mobile: string; email: string | null; notes: string | null; cancel_reason: string | null; token_hash: string }>(
    "select customer_name, mobile, email, notes, cancel_reason, token_hash from bookings",
  );
  const payments = await db.all<{ reference: string | null; note: string | null }>("select reference, note from payments");
  const enquiries = await db.all<{ name: string; mobile: string; message: string }>("select name, mobile, message from enquiries");
  const out = new Set<string>();
  const add = (value: string | null) => {
    if (value && value.trim().length >= 4) out.add(value.trim());
  };
  for (const b of bookings) {
    add(b.customer_name);
    for (const part of b.customer_name.split(" ")) add(part);
    add(b.mobile);
    add(b.mobile.slice(1)); // also without the leading zero, as in +63…
    add(b.email);
    add(b.notes);
    add(b.cancel_reason);
    add(b.token_hash);
  }
  for (const p of payments) {
    add(p.reference);
    add(p.note);
  }
  for (const e of enquiries) {
    add(e.name);
    add(e.mobile);
    add(e.mobile.replace(/\s/g, ""));
    add(e.message);
  }
  return [...out];
}

function expectClean(label: string, text: string, forbidden: string[]) {
  for (const secret of forbidden) expect(text.includes(secret), `${label} contains "${secret.slice(0, 6)}…"`).toBe(false);
  expect(text, label).not.toMatch(/customer|mobile|email|reference|gcash|token|09\d{9}/i);
}

describe("privacy: what leaves the booking system", () => {
  it("the sample data really has what must be protected", async () => {
    const forbidden = await secrets();
    expect(forbidden.length).toBeGreaterThan(60);
    expect(forbidden).toContain("Juana Sample");
    expect(forbidden).toContain("09170000001");
    expect(forbidden).toContain("guest1@example.com");
    expect(forbidden).toContain("SAMPLE000001");
    expect(forbidden).toContain("Corazon Enquirer");
  });

  it("every answer to a neighbour is free of guest and payment details, and uses only the listed fields", async () => {
    const forbidden = await secrets();
    const asks: ["site" | "kpi", "GET" | "POST", string, string][] = [
      ["site", "GET", "packages", "/api/suite/packages"],
      ["site", "GET", "availability", "/api/suite/availability?date=2026-12-15"],
      ["site", "GET", "availability", "/api/suite/availability?date=2026-12-16"],
      ["site", "GET", "availability", "/api/suite/availability?date=2026-12-29"],
      ["site", "GET", "availability", "/api/suite/availability?date=not-a-date"],
      ["kpi", "GET", "kpi", "/api/suite/kpi?week=2026-11-30"],
      ["kpi", "GET", "kpi", "/api/suite/kpi?week=2026-12-07"],
      ["kpi", "GET", "kpi", "/api/suite/kpi?week=2026-12-14"],
      ["kpi", "GET", "kpi", "/api/suite/kpi?week=2026-12-15"],
      ["kpi", "GET", "summary", "/api/suite/summary"],
      ["kpi", "GET", "health", "/api/suite/health"],
    ];
    stubFetch();
    let checked = 0;
    for (const [caller, method, name, path] of asks) {
      const mod = (await import(/* @vite-ignore */ `@/app/api/suite/${name}/route`)) as Record<string, (r: Request) => Promise<Response>>;
      const response = await mod[method](await signedRequest(caller, method, path));
      const text = await response.text();
      expectClean(path, text, forbidden);
      for (const key of everything(JSON.parse(text)).keys) expect(ALLOWED_KEYS.has(key), `${path} has the field "${key}"`).toBe(true);
      checked += 1;
    }
    expect(checked).toBe(asks.length);
    // The one place personal details arrive: the enquiry. The receipt says nothing back, even when it is refused.
    const enquiries = (await import("@/app/api/suite/enquiries/route")).POST;
    for (const body of [
      { name: "Private Person", mobile: "09181234567", occasion: "Wedding", preferred_date: null, guests: null, message: "Private message" },
      { name: "Private Person", mobile: "09181234567", occasion: "Wedding", preferred_date: "soon", guests: null, message: "Private message" },
    ]) {
      const text = await (await enquiries(await signedRequest("site", "POST", "/api/suite/enquiries", JSON.stringify(body)))).text();
      expect(text).not.toMatch(/Private|0918|Wedding/);
      expectClean("enquiries", text, forbidden);
    }
  });

  it("every event queued by the sample data, and every envelope actually sent, is free of them too", async () => {
    const forbidden = await secrets();
    const rows = await outbox(db);
    // Of the 18 sample bookings, 2 are still waiting and 1 was rejected: 15 were confirmed. Of those, 1 was cancelled and 6 completed.
    expect(rows.map((r) => r.type).sort()).toEqual([...Array(1).fill("booking.cancelled"), ...Array(6).fill("booking.completed"), ...Array(15).fill("booking.confirmed")]);
    for (const row of rows) {
      expect(row.target).toBe("stock");
      expect(Object.keys(JSON.parse(row.payload))).toEqual(["code", "date", "start", "end", "ends_next_day", "package", "guests", "status"]);
      expectClean(`${row.type} payload`, row.payload, forbidden);
    }
    const calls = stubFetch();
    await drainOutbox(db, { config: readSuiteConfig("book") }, { maxPerTarget: 100 });
    expect(calls).toHaveLength(rows.length);
    for (const call of calls) {
      expect(call.url).toBe("https://stock.test/api/suite/events");
      expectClean("event envelope", call.body, forbidden);
      for (const key of everything(JSON.parse(call.body)).keys) expect(ALLOWED_KEYS.has(key), `an event has the field "${key}"`).toBe(true);
      expect(Object.keys(call.headers).sort()).toEqual(["accept", "content-type", "x-suite-app", "x-suite-signature", "x-suite-timestamp"]);
    }
  });

  it("what the booking system asks its neighbours carries a booking code or a date, never a person", async () => {
    const forbidden = await secrets();
    const asked: string[] = [];
    const fake = (async (input: RequestInfo | URL, init?: RequestInit) => {
      asked.push(`${init?.method ?? "GET"} ${String(input)} ${typeof init?.body === "string" ? init.body : ""}`);
      return json(200, { costs: [], on_leave: [], staff: [] });
    }) as typeof fetch;
    const suite = defineSuite({ app: "book", version: "test", db: () => db, env: { NODE_ENV: "test", SUITE_SECRET, ...SUITE_URLS }, fetch: fake });
    for (const b of await db.all<{ code: string }>("select code from bookings")) await readSuppliesUsed(suite, b.code);
    await readOnLeave(suite, "2026-12-15");
    await readStaffNames(suite);
    expect(asked).toHaveLength(20);
    for (const line of asked) {
      expect(line).toMatch(/^GET https:\/\/(stock|hr)\.test\/api\/suite\/(bookings\/costs\?codes=VW-\d{4}-\d{4}|on-leave\?date=2026-12-15|staff) $/);
      expectClean("outbound read", line, forbidden);
    }
  });
});
