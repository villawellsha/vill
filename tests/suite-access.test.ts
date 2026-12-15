import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/db-core";
import { createSessionToken, SESSION_COOKIE } from "@/lib/session";
import { SESSION_SECONDS } from "@/lib/suite/session";
import { book, NOW, villaDb } from "./helpers";
import { cookieHeader, forgedCookie, OWN_SECRET, sessionCookie, stubFetch, suiteEnv, SUITE_SESSION_SECRET } from "./suite-helpers";

// SPEC-07 section 8, test 4: each role reaches exactly the pages in the
// section 5 table and is rejected by the actions it may not use; a cookie
// signed with the wrong secret, expired, or with an unknown role is rejected.

// ── What Next provides at run time, replaced so pages' actions can be called directly ──
const jar = new Map<string, string>();
let db: Db;
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name) } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error(`redirect ${to}`), { digest: `NEXT_REDIRECT;${to}` });
  },
  notFound: () => {
    throw Object.assign(new Error("not found"), { digest: "NEXT_NOT_FOUND" });
  },
}));
vi.mock("@/lib/db", () => ({ getDb: async () => db }));

const OWNER_PAGES = ["/admin/packages", "/admin/packages/3", "/admin/settings", "/integration"];
const MANAGE_PAGES = ["/admin", "/admin/calendar", "/admin/bookings", "/admin/bookings/new", "/admin/bookings/12", "/admin/enquiries"];
const STAFF_PAGES = ["/admin/today"];
const ALL_PAGES = [...OWNER_PAGES, ...MANAGE_PAGES, ...STAFF_PAGES];

beforeEach(() => {
  suiteEnv();
  stubFetch(); // the neighbours are never real
  jar.clear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function open(path: string, cookie: string | null) {
  const { middleware } = await import("@/middleware");
  const response = await middleware(new NextRequest(`https://book.test${path}`, { headers: cookie ? { cookie } : {} }));
  const location = response.headers.get("location");
  return { allowed: location === null, location: location ? new URL(location).pathname + new URL(location).search : null };
}

describe("pages by role (middleware)", () => {
  it("the Owner reaches every page", async () => {
    const cookie = cookieHeader(await sessionCookie("owner"));
    for (const path of ALL_PAGES) expect(await open(path, cookie), path).toEqual({ allowed: true, location: null });
  });

  it("the Manager reaches everything except packages, settings and the integration page", async () => {
    const cookie = cookieHeader(await sessionCookie("manager"));
    for (const path of [...MANAGE_PAGES, ...STAFF_PAGES]) expect((await open(path, cookie)).allowed, path).toBe(true);
    for (const path of OWNER_PAGES) expect(await open(path, cookie), path).toEqual({ allowed: false, location: "/admin" });
  });

  it("Staff reach only today's and tomorrow's bookings", async () => {
    const cookie = cookieHeader(await sessionCookie("staff"));
    for (const path of STAFF_PAGES) expect((await open(path, cookie)).allowed, path).toBe(true);
    for (const path of [...MANAGE_PAGES, ...OWNER_PAGES]) expect(await open(path, cookie), path).toEqual({ allowed: false, location: "/admin/today" });
  });

  it("the app's own password login is the Owner", async () => {
    const cookie = `${SESSION_COOKIE}=${await createSessionToken(OWN_SECRET)}`;
    for (const path of ALL_PAGES) expect((await open(path, cookie)).allowed, path).toBe(true);
  });

  it("no cookie, a wrong secret, an expired cookie and an unknown role all go to the login page", async () => {
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const longAgo = () => new Date(Date.now() - (SESSION_SECONDS + 60) * 1000);
    const refused: (string | null)[] = [
      null,
      cookieHeader(await forgedCookie("another-secret-0123456789-abcdefghijkl", { k: "s", role: "owner", name: "Mallory", exp })),
      cookieHeader(await sessionCookie("owner", "Liza B.", longAgo)),
      cookieHeader(await forgedCookie(SUITE_SESSION_SECRET, { k: "s", role: "admin", name: "Mallory", exp })),
      cookieHeader(await forgedCookie(SUITE_SESSION_SECRET, { k: "e", role: "owner", name: "Mallory", exp })), // an enter token is not a session
      cookieHeader("garbage"),
    ];
    for (const cookie of refused) {
      for (const path of ALL_PAGES) expect(await open(path, cookie), `${path} ${cookie}`).toEqual({ allowed: false, location: "/admin/login" });
    }
  });

  it("with SUITE_SESSION_SECRET unset no suite cookie is accepted, and the own login still works", async () => {
    const suiteCookie = cookieHeader(await sessionCookie("owner"));
    suiteEnv({ secrets: false, urls: false });
    expect((await open("/admin", suiteCookie)).location).toBe("/admin/login");
    expect((await open("/admin", `${SESSION_COOKIE}=${await createSessionToken(OWN_SECRET)}`)).allowed).toBe(true);
  });

  it("someone already signed in is sent from the login page to their own home", async () => {
    expect((await open("/admin/login", cookieHeader(await sessionCookie("staff")))).location).toBe("/admin/today");
    expect((await open("/admin/login", cookieHeader(await sessionCookie("manager")))).location).toBe("/admin");
    expect((await open("/admin/login", null)).allowed).toBe(true);
  });

  it("/api/suite/ is left to the signature check, not the login", async () => {
    const { config } = await import("@/middleware");
    expect(config.matcher.some((m: string) => m.startsWith("/api"))).toBe(false);
  });
});

// ── Every server action checks the role itself ────────────────────────────

const MANAGE_ACTIONS = {
  console: ["verifyPaymentAction", "rejectPaymentAction", "recordPaymentAction", "cancelBookingAction", "completeBookingAction", "saveNotesAction",
    "renewLinkAction", "createStaffBookingAction", "createBlockAction", "deleteBlockAction"],
  enquiries: ["saveEnquiryAction"],
};
const OWNER_ACTIONS = {
  packages: ["savePackageAction", "removePackageAction", "saveSlotAction", "removeSlotAction", "saveSettingsAction"],
  integration: ["retryNowAction", "sendTestAction"],
};

type Action = (previous: unknown, data: FormData) => Promise<{ ok: boolean; message: string }>;

async function modules(): Promise<Record<string, Record<string, Action>>> {
  return {
    console: (await import("@/app/admin/(console)/actions")) as never,
    enquiries: (await import("@/app/admin/(console)/enquiries/actions")) as never,
    packages: (await import("@/app/admin/(console)/packages/actions")) as never,
    integration: (await import("@/app/integration/actions")) as never,
  };
}

/** The whole database as text, to prove a refused action changed nothing. */
async function snapshot(): Promise<string> {
  const tables = ["bookings", "payments", "blocks", "packages", "package_slots", "settings", "enquiries", "suite_outbox"];
  const out: unknown[] = [];
  for (const table of tables) out.push(await db.all(`select * from ${table} order by 1`));
  return JSON.stringify(out);
}

/** A form that would really change something if the action let it through. */
async function loadedForm(): Promise<FormData> {
  const booking = (await db.get<{ id: number }>("select id from bookings order by id limit 1"))!;
  const payment = (await db.get<{ id: number }>("select id from payments order by id limit 1"))!;
  const pkg = (await db.get<{ id: number }>("select id from packages order by id limit 1"))!;
  const slot = (await db.get<{ id: number }>("select id from package_slots order by id limit 1"))!;
  const data = new FormData();
  const fields: Record<string, string> = {
    bookingId: String(booking.id), paymentId: String(payment.id), id: String(pkg.id), packageId: String(pkg.id), slotId: String(slot.id),
    reason: "Testing", notes: "Changed", kind: "balance", amount: "100", method: "cash", space: "villa", startDate: "2027-03-01", startTime: "00:00",
    endDate: "2027-03-01", endTime: "23:59", blockId: "1", enquiryId: "1", status: "closed", target: "stock",
    gcashNumber: "0999 999 9999", gcashName: "Changed", depositPercent: "10", fullPaymentDays: "1", prepMinutes: "0", guestRoomsTotal: "9", maxDaysAhead: "30",
    label: "Changed", start: "09:00", end: "10:00",
  };
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

describe("server actions by role", () => {
  beforeEach(async () => {
    db = await villaDb();
    await book(db, "fra", "Day", "2026-12-20", {}, NOW);
    await db.run("insert into enquiries (name, mobile, message, created_at, updated_at) values ('Test Person', '09170000001', 'Hello', $1, $1)", [NOW.toISOString()]);
  });

  it("the action lists in this test are complete (a new action cannot be forgotten)", async () => {
    const found = await modules();
    for (const [name, list] of Object.entries({ ...MANAGE_ACTIONS, ...OWNER_ACTIONS })) {
      expect(Object.keys(found[name]).filter((key) => typeof found[name][key] === "function").sort(), name).toEqual([...list].sort());
    }
  });

  it("Staff are refused by every action, and nothing changes", async () => {
    const found = await modules();
    jar.set("suite_session", await sessionCookie("staff"));
    const before = await snapshot();
    for (const [name, list] of Object.entries({ ...MANAGE_ACTIONS, ...OWNER_ACTIONS })) {
      for (const action of list) {
        expect(await found[name][action]({ ok: true, message: "" }, await loadedForm()), action).toEqual({ ok: false, message: "Your sign-in does not allow this." });
      }
    }
    expect(await snapshot()).toBe(before);
  });

  it("the Manager is refused by the package, settings and integration actions, and nothing changes", async () => {
    const found = await modules();
    jar.set("suite_session", await sessionCookie("manager"));
    const before = await snapshot();
    for (const [name, list] of Object.entries(OWNER_ACTIONS)) {
      for (const action of list) {
        expect(await found[name][action]({ ok: true, message: "" }, await loadedForm()), action).toEqual({ ok: false, message: "Your sign-in does not allow this." });
      }
    }
    expect(await snapshot()).toBe(before);
  });

  it("the Manager may use the booking, payment, block and enquiry actions", async () => {
    const found = await modules();
    jar.set("suite_session", await sessionCookie("manager"));
    expect(await found.console.saveNotesAction({}, await loadedForm())).toEqual({ ok: true, message: "Notes saved." });
    expect((await found.console.verifyPaymentAction({}, await loadedForm())).ok).toBe(true);
    expect((await found.enquiries.saveEnquiryAction({}, await loadedForm())).ok).toBe(true);
    expect((await db.get<{ status: string }>("select status from enquiries"))!.status).toBe("closed");
  });

  it("the Owner may use the package and settings actions, by suite session or by the app's own login", async () => {
    const found = await modules();
    jar.set("suite_session", await sessionCookie("owner"));
    expect((await found.packages.saveSettingsAction({}, await loadedForm())).ok).toBe(true);
    jar.clear();
    jar.set(SESSION_COOKIE, await createSessionToken(OWN_SECRET));
    const form = await loadedForm();
    form.set("gcashName", "Own Login");
    expect((await found.packages.saveSettingsAction({}, form)).ok).toBe(true);
    expect((await db.get<{ value: string }>("select value from settings where key = 'gcash_name'"))!.value).toBe("Own Login");
  });

  it("with no session, or a cookie that must be refused, every action sends the person to the login page and changes nothing", async () => {
    const found = await modules();
    const exp = Math.floor(Date.now() / 1000) + 3600;
    const cookies = [
      null,
      await forgedCookie("another-secret-0123456789-abcdefghijkl", { k: "s", role: "owner", name: "Mallory", exp }),
      await sessionCookie("owner", "Liza B.", () => new Date(Date.now() - (SESSION_SECONDS + 60) * 1000)),
      await forgedCookie(SUITE_SESSION_SECRET, { k: "s", role: "admin", name: "Mallory", exp }),
    ];
    const before = await snapshot();
    for (const cookie of cookies) {
      jar.clear();
      if (cookie) jar.set("suite_session", cookie);
      for (const [name, list] of Object.entries({ ...MANAGE_ACTIONS, ...OWNER_ACTIONS })) {
        for (const action of list) {
          await expect(found[name][action]({ ok: true, message: "" }, await loadedForm()), action).rejects.toThrow("redirect /admin/login");
        }
      }
    }
    expect(await snapshot()).toBe(before);
  });
});

describe("what Staff are shown", () => {
  it("today's and tomorrow's bookings only, with no payment details and no contact details", async () => {
    db = await villaDb();
    await book(db, "fra", "Day", "2026-12-01", { source: "staff", name: "Today Person" }, NOW);
    await book(db, "frb", "Day", "2026-12-02", { name: "Tomorrow Person" }, NOW);
    await book(db, "corp", undefined, "2026-12-03", { name: "Later Person" }, NOW);
    const { nearBookings } = await import("@/lib/admin");
    const near = await nearBookings(db, NOW);
    expect(near.today.map((b) => b.guest)).toEqual(["Today Person"]);
    expect(near.tomorrow.map((b) => b.guest)).toEqual(["Tomorrow Person"]);
    for (const row of [...near.today, ...near.tomorrow]) {
      expect(Object.keys(row).sort()).toEqual(["code", "end_at", "guest", "guests", "note", "occasion", "package", "slot", "start_at", "status"]);
    }
    expect(JSON.stringify(near)).not.toMatch(/0917|REF0|price|deposit|balance|paid/i);
  });
});
