// SPEC-07 section 5 (test 4) for the shop's admin: Owner everything, Manager
// orders only, Staff no access; the shop's own password login counts as Owner.
// Checked three ways: the role table, the real middleware, and the real server
// actions (with only Next's request plumbing and the database singleton replaced).
// Written before the code it tests.
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/lib/db-core";
import { placeOrder } from "@/lib/orders";
import { adminRole, areaOf, homeFor, roleMay } from "@/lib/roles";
import { createSessionToken, SESSION_COOKIE } from "@/lib/session";
import { createSessionValue, SUITE_SESSION_COOKIE, type SuiteRole } from "@/lib/suite/session";
import { addProduct, checkout, count, testDb } from "./helpers";
import { linkedEnv, runtimeOf, SECRET, SESSION_SECRET } from "./suite-helpers";

const jar = new Map<string, string>();
const holder: { db?: Db } = {};

class Redirected extends Error {
  digest = "NEXT_REDIRECT";
  constructor(readonly to: string) {
    super(`redirect ${to}`);
  }
}

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (name: string) => void jar.delete(name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Redirected(to);
  },
  notFound: () => {
    throw new Error("not found");
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), after: (task: () => unknown) => void task() }));
vi.mock("@/lib/db", () => ({ getDb: async () => holder.db }));

const t = testDb();
const OWN_SECRET = "own-admin-session-secret-for-tests";
const WRONG_SECRET = "another-session-secret-0123456789-zzzzzz";

beforeEach(() => {
  jar.clear();
  holder.db = t.db;
  vi.stubEnv("ADMIN_PASSWORD", "own-password");
  vi.stubEnv("SESSION_SECRET", OWN_SECRET);
  vi.stubEnv("SUITE_SECRET", SECRET);
  vi.stubEnv("SUITE_SESSION_SECRET", SESSION_SECRET);
  vi.stubEnv("SUITE_URL_KPI", "https://kpi.test");
  for (const name of ["SITE", "HR", "SHOP", "BOOK", "STOCK"]) vi.stubEnv(`SUITE_URL_${name}`, "");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

const suiteCookie = (role: string, secret = SESSION_SECRET, now = () => new Date()) =>
  createSessionValue(runtimeOf("shop", linkedEnv({ SUITE_SESSION_SECRET: secret }), undefined, now), { role: role as SuiteRole, name: "Maria S." });

type Who = "owner" | "manager" | "staff" | "own" | "nobody";
async function cookiesFor(who: Who): Promise<Record<string, string>> {
  if (who === "nobody") return {};
  if (who === "own") return { [SESSION_COOKIE]: await createSessionToken(OWN_SECRET) };
  return { [SUITE_SESSION_COOKIE]: await suiteCookie(who) };
}
async function signIn(who: Who) {
  jar.clear();
  for (const [name, value] of Object.entries(await cookiesFor(who))) jar.set(name, value);
}

const PAGES = ["/admin", "/admin/orders", "/admin/orders/BL-2612-0001", "/admin/products", "/admin/products/new", "/admin/products/3", "/admin/settings", "/admin/integration"];
const ORDER_PAGES = ["/admin/orders", "/admin/orders/BL-2612-0001"];

describe("the role table", () => {
  it("maps each page to its area", () => {
    expect(PAGES.map(areaOf)).toEqual(["owner", "orders", "orders", "owner", "owner", "owner", "owner", "owner"]);
    // Nothing that merely starts with the same letters counts as an orders page.
    expect(areaOf("/admin/orders-export")).toBe("owner");
  });
  it("Owner everything, Manager orders only, Staff nothing; the shop's own login is the Owner", () => {
    expect(adminRole(true, null)).toBe("owner");
    expect(adminRole(true, "staff")).toBe("owner");
    expect(adminRole(false, "owner")).toBe("owner");
    expect(adminRole(false, "manager")).toBe("manager");
    expect(adminRole(false, "staff")).toBeNull();
    expect(adminRole(false, null)).toBeNull();
    expect([roleMay("owner", "owner"), roleMay("owner", "orders"), roleMay("manager", "orders"), roleMay("manager", "owner")]).toEqual([true, true, true, false]);
    expect([homeFor("owner"), homeFor("manager")]).toEqual(["/admin", "/admin/orders"]);
  });
});

describe("middleware: each role reaches exactly its pages", () => {
  async function visit(path: string, cookies: Record<string, string>, method = "GET") {
    const { middleware } = await import("@/middleware");
    const request = new NextRequest(`https://shop.test${path}`, { method, headers: { cookie: Object.entries(cookies).map(([k, v]) => `${k}=${v}`).join("; ") } });
    const response = await middleware(request);
    const location = response.headers.get("location");
    return { status: response.status, to: location ? location.replace("https://shop.test", "") : null, passed: response.headers.get("x-middleware-next") === "1" };
  }

  it("Owner (suite) and the shop's own login open every admin page", async () => {
    for (const who of ["owner", "own"] as const) {
      for (const page of PAGES) expect([who, page, (await visit(page, await cookiesFor(who))).passed]).toEqual([who, page, true]);
    }
  });

  it("Manager opens the orders pages and is sent to them from anywhere else", async () => {
    const cookies = await cookiesFor("manager");
    for (const page of PAGES) {
      const result = await visit(page, cookies);
      if (ORDER_PAGES.includes(page)) expect([page, result.passed]).toEqual([page, true]);
      else expect([page, result.passed, result.to]).toEqual([page, false, "/admin/orders"]);
    }
  });

  it("Manager cannot post to a page outside orders", async () => {
    const cookies = await cookiesFor("manager");
    expect((await visit("/admin/products/3", cookies, "POST")).status).toBe(403);
    expect((await visit("/admin/settings", cookies, "POST")).status).toBe(403);
    expect((await visit("/admin/orders/BL-2612-0001", cookies, "POST")).passed).toBe(true);
  });

  it("Staff has no access and goes back to the launcher", async () => {
    const cookies = await cookiesFor("staff");
    for (const page of PAGES) expect([page, (await visit(page, cookies)).to]).toEqual([page, "https://kpi.test/suite?notice=no-access"]);
  });

  it("Staff goes to the shop's own login when there is no launcher", async () => {
    vi.stubEnv("SUITE_URL_KPI", "");
    const cookies = await cookiesFor("staff");
    expect((await visit("/admin/orders", cookies)).to).toBe("/admin/login");
    // And the login page itself opens: no redirect loop.
    expect((await visit("/admin/login", cookies)).passed).toBe(true);
  });

  it("nobody, a wrong secret, an expired cookie and an unknown role all land on the login page", async () => {
    const thirteenHoursAgo = () => new Date(Date.now() - 13 * 60 * 60 * 1000);
    const forgedRole = async () => {
      // Signed with the right secret, but a role the suite does not have.
      const good = await suiteCookie("owner");
      const body = Buffer.from(JSON.stringify({ k: "s", role: "admin", name: "X", exp: Math.floor(Date.now() / 1000) + 600 })).toString("base64url");
      return `${body}.${good.split(".")[1]}`;
    };
    const cases: Record<string, string>[] = [
      {},
      { [SUITE_SESSION_COOKIE]: await suiteCookie("owner", WRONG_SECRET) },
      { [SUITE_SESSION_COOKIE]: await suiteCookie("owner", SESSION_SECRET, thirteenHoursAgo) },
      { [SUITE_SESSION_COOKIE]: await forgedRole() },
      { [SUITE_SESSION_COOKIE]: "not-a-cookie" },
      { [SESSION_COOKIE]: await createSessionToken("some-other-own-secret") },
    ];
    for (const cookies of cases) {
      for (const page of PAGES) expect([page, (await visit(page, cookies)).to]).toEqual([page, "/admin/login"]);
    }
  });

  it("the login page sends someone already signed in to their home page", async () => {
    expect((await visit("/admin/login", await cookiesFor("owner"))).to).toBe("/admin");
    expect((await visit("/admin/login", await cookiesFor("own"))).to).toBe("/admin");
    expect((await visit("/admin/login", await cookiesFor("manager"))).to).toBe("/admin/orders");
    expect((await visit("/admin/login", {})).passed).toBe(true);
  });

  it("a suite cookie is ignored when SUITE_SESSION_SECRET is unset", async () => {
    const cookies = await cookiesFor("owner");
    vi.stubEnv("SUITE_SESSION_SECRET", "");
    expect((await visit("/admin", cookies)).to).toBe("/admin/login");
  });
});

describe("server actions: each role is refused by the actions it may not use", () => {
  const productPayload = (slug: string) => ({
    id: null, name: "Role Test", slug, category: "Pantry", description: "", details: "", howToUse: "", price: 100, compareAt: null,
    images: [], featured: false, active: true, hero: false, variants: [{ id: null, name: "Standard", sku: "", stock: 1, active: true }],
  });
  const settingsForm = () => {
    const data = new FormData();
    for (const [key, value] of Object.entries({ free_shipping_threshold: "2000", gcash_number: "0918 111 2222", gcash_name: "Juan D.", shipping_fee_ncr: "80", shipping_fee_luzon: "160", shipping_fee_vismin: "220", low_stock_threshold: "3" })) data.set(key, value);
    return data;
  };
  const form = (fields: Record<string, string>) => {
    const data = new FormData();
    for (const [key, value] of Object.entries(fields)) data.set(key, value);
    return data;
  };
  const IDLE = { ok: true, message: "" };

  async function newOrder(): Promise<number> {
    const p = await addProduct(t.db, { variants: [{ stock: 5 }] });
    const placed = await placeOrder(t.db, checkout([{ variantId: p.variantIds[0], qty: 1 }]));
    if (!placed.ok) throw new Error(placed.message);
    return placed.orderId;
  }
  const statusOf = async (orderId: number) => (await t.db.get<{ status: string }>("select status from orders where id = $1", [orderId]))!.status;

  /** Runs an action and reports what came of it: its answer, or where it redirected. */
  async function outcome(run: () => Promise<{ ok: boolean; message: string } | void>) {
    try {
      const result = await run();
      return result ? (result.ok ? "done" : `refused: ${result.message}`) : "done";
    } catch (error) {
      if (error instanceof Redirected) return `redirect ${error.to}`;
      throw error;
    }
  }

  it("order actions: Owner, the shop's own login and Manager may; Staff and nobody may not", async () => {
    const orders = await import("@/app/admin/(console)/orders/actions");
    for (const who of ["owner", "own", "manager"] as const) {
      const orderId = await newOrder();
      await signIn(who);
      expect([who, await outcome(() => orders.changeOrderStatus(IDLE, form({ orderId: String(orderId), action: "confirm" })))]).toEqual([who, "done"]);
      expect(await statusOf(orderId)).toBe("confirmed");
      expect([who, await outcome(() => orders.saveOrderNotes(IDLE, form({ orderId: String(orderId), notes: "Called." })))]).toEqual([who, "done"]);
    }
    for (const who of ["staff", "nobody"] as const) {
      const orderId = await newOrder();
      await signIn(who);
      expect(await outcome(() => orders.changeOrderStatus(IDLE, form({ orderId: String(orderId), action: "confirm" })))).toBe("redirect /admin/login");
      expect(await outcome(() => orders.saveOrderNotes(IDLE, form({ orderId: String(orderId), notes: "x" })))).toBe("redirect /admin/login");
      expect(await statusOf(orderId)).toBe("new");
    }
  });

  it("product, settings and integration actions: Owner and the shop's own login only", async () => {
    const products = await import("@/app/admin/(console)/products/actions");
    const settings = await import("@/app/admin/(console)/settings/actions");
    const integration = await import("@/app/admin/(console)/integration/actions");

    for (const who of ["manager", "staff", "nobody"] as const) {
      await signIn(who);
      const refusal = who === "manager" ? /^refused: .*Owner/ : /^redirect \/admin\/login$/;
      expect(await outcome(() => products.saveProductAction(productPayload(`refused-${who}`)))).toMatch(refusal);
      expect(await outcome(() => products.removeProductAction(IDLE, form({ id: "1" })))).toMatch(refusal);
      expect(await outcome(() => settings.saveSettingsAction(IDLE, settingsForm()))).toMatch(refusal);
      expect(await outcome(() => integration.retryAction(IDLE, new FormData()))).toMatch(refusal);
      expect(await outcome(() => integration.sendTestAction(IDLE, form({ target: "kpi" })))).toMatch(refusal);
    }
    expect(await count(t.db, "products")).toBe(0);
    expect(await count(t.db, "suite_outbox")).toBe(0);
    expect((await t.db.get<{ value: string }>("select value from settings where key = 'shipping_fee_ncr'"))!.value).toBe("100");

    for (const who of ["owner", "own"] as const) {
      await signIn(who);
      // A new product redirects to its own page: that is the action having worked.
      expect(await outcome(() => products.saveProductAction(productPayload(`made-by-${who}`)))).toMatch(/^redirect \/admin\/products\/\d+\?created=1$/);
      expect(await outcome(() => settings.saveSettingsAction(IDLE, settingsForm()))).toBe("done");
      expect(await outcome(() => integration.retryAction(IDLE, new FormData()))).toBe("done");
    }
    expect(await count(t.db, "products")).toBe(2);
  });
});
