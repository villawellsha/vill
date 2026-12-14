import { beforeAll, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactElement } from "react";

// Renders every back-office page against a schema-only database (SEED_DEMO=0)
// to prove empty states render instead of crashing, and checks that every
// admin server action refuses to run without a session.

const auth = vi.hoisted(() => ({ allowed: true }));
vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`REDIRECT ${to}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
  usePathname: () => "/admin",
}));
vi.mock("@/lib/auth-server", () => ({
  requireAdmin: async () => {
    if (!auth.allowed) throw new Error("REDIRECT /admin/login");
  },
}));

const sp = (o: Record<string, string> = {}) => Promise.resolve(o);
async function html(el: Promise<ReactElement> | ReactElement) {
  return renderToStaticMarkup(await el);
}

beforeAll(async () => {
  process.env.DATABASE_PATH = ":memory:";
  process.env.SEED_DEMO = "0";
});

describe("back office on an empty database", () => {
  it("has no data at all", async () => {
    const { listBookings } = await import("@/lib/repo/bookings");
    const { listPackages } = await import("@/lib/repo/packages");
    expect(await listBookings()).toEqual([]);
    expect(await listPackages()).toEqual([]);
  });

  it("dashboard shows empty states", async () => {
    const { default: Page } = await import("@/app/admin/(panel)/page");
    const out = await html(Page());
    expect(out).toContain("Nothing at the villa today.");
    expect(out).toContain("No requests waiting");
    expect(out).toContain("No new messages");
  });

  it("calendar shows an empty month", async () => {
    const { default: Page } = await import("@/app/admin/(panel)/calendar/page");
    const out = await html(Page({ searchParams: sp({ month: "2027-02" }) }));
    expect(out).toContain("Nothing booked or blocked in February 2027.");
    // A bad month falls back to the current one instead of throwing.
    await expect(html(Page({ searchParams: sp({ month: "nope" }) }))).resolves.toContain("Day by day");
  });

  it("bookings, new booking, inquiries, packages, content and settings render", async () => {
    const bookings = (await import("@/app/admin/(panel)/bookings/page")).default;
    expect(await html(bookings({ searchParams: sp() }))).toContain("No bookings yet.");
    expect(await html(bookings({ searchParams: sp({ status: "bogus", from: "x", q: "zzz" }) }))).toContain("No bookings match these filters.");

    const newBooking = (await import("@/app/admin/(panel)/bookings/new/page")).default;
    expect(await html(newBooking({ searchParams: sp({ inquiry: "999", date: "bad" }) }))).toContain("Add a package first.");

    const inquiries = (await import("@/app/admin/(panel)/inquiries/page")).default;
    expect(await html(inquiries({ searchParams: sp() }))).toContain("No inquiries yet.");

    const packages = (await import("@/app/admin/(panel)/packages/page")).default;
    const pk = await html(packages({ searchParams: sp() }));
    expect(pk).toContain("No packages yet.");
    expect(pk).toContain("No current or upcoming blackouts.");

    const content = (await import("@/app/admin/(panel)/content/page")).default;
    const ct = await html(content());
    expect(ct).toContain("No reviews yet.");
    expect(ct).toContain("No FAQs yet.");
    expect(ct).toContain("No gallery images yet.");

    const settings = (await import("@/app/admin/(panel)/settings/page")).default;
    expect(await html(settings())).toContain("Villa Wellsha");
  });

  it("unknown booking and package ids are a 404, not a crash", async () => {
    const booking = (await import("@/app/admin/(panel)/bookings/[id]/page")).default;
    await expect(booking({ params: Promise.resolve({ id: "42" }), searchParams: sp() })).rejects.toThrow("NOT_FOUND");
    await expect(booking({ params: Promise.resolve({ id: "abc" }), searchParams: sp() })).rejects.toThrow("NOT_FOUND");
    const pkg = (await import("@/app/admin/(panel)/packages/[id]/page")).default;
    await expect(pkg({ params: Promise.resolve({ id: "42" }), searchParams: sp() })).rejects.toThrow("NOT_FOUND");
  });
});

describe("admin server actions", () => {
  it("every action rejects a request without a valid session", async () => {
    const actions = await import("@/app/admin/(panel)/actions");
    const names = Object.keys(actions);
    expect(names.length).toBeGreaterThanOrEqual(20);
    auth.allowed = false;
    try {
      for (const name of names) {
        const fn = (actions as Record<string, (...a: unknown[]) => Promise<unknown>>)[name];
        const fd = new FormData();
        fd.set("id", "1");
        // Actions take either (formData) or (prevState, formData).
        await expect(fn.length === 1 ? fn(fd) : fn({}, fd), name).rejects.toThrow("REDIRECT /admin/login");
      }
    } finally {
      auth.allowed = true;
    }
  });

  it("validates input and saves through the repos when signed in", async () => {
    const actions = await import("@/app/admin/(panel)/actions");
    const { getSettings } = await import("@/lib/repo/settings");
    const { getContent } = await import("@/lib/repo/content");
    const form = (o: Record<string, string | string[]>) => {
      const fd = new FormData();
      for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) fd.append(k, x);
      return fd;
    };

    const bad = await actions.saveSettingsAction({}, form({ gcash_number: "", deposit_percent: "150", buffer_hours: "2", address: "x", email: "nope" }));
    expect(bad.ok).toBe(false);
    expect(Object.keys(bad.errors ?? {})).toEqual(expect.arrayContaining(["gcash_number", "deposit_percent", "email"]));
    expect(bad.values?.deposit_percent).toEqual(["150"]);

    const good = await actions.saveSettingsAction(
      {},
      form({
        gcash_name: "Owner", gcash_number: "0917 000 0000", deposit_percent: "30", buffer_hours: "3", weekend_days: ["6", "0"],
        address: "Lot 8, 107 Morena St.", email: "villawellsha@gmail.com", facebook_url: "", airbnb_url: "",
      }),
    );
    expect(good.ok).toBe(true);
    expect(await getSettings()).toMatchObject({ deposit_percent: 30, buffer_hours: 3, weekend_days: [6, 0], rates_are_placeholder: false, gcash_number: "0917 000 0000" });

    // Row lists: blank "add" row is skipped, ticked rows are removed, flags follow the row index.
    const stats = await actions.saveStatsAction({}, form({ value: ["120+", "5", ""], label: ["events hosted", "years open", ""], placeholder: ["1"], remove: ["0"] }));
    expect(stats.ok).toBe(true);
    expect(await getContent("stats")).toEqual([{ value: "5", label: "years open", is_placeholder: true }]);
    expect((await actions.saveFaqsAction({}, form({ q: ["Only a question"], a: [""] }))).ok).toBe(false);

    // Package: validation, slug uniqueness, then a blackout over nothing is fine.
    const pkg = {
      slug: "test-event", name: "Test Event", kind: "event", start_time: "09:00", end_time: "12:00", end_day_offset: "0",
      included_pax: "10", max_pax: "20", extra_pax_fee: "100", base_rate: "5000", weekend_rate: "6000", inclusions: "A\n\nB", photos: "",
      sort: "1", active: "on", occasions: ["birthday", "corporate"],
    };
    const wrong = await actions.savePackageAction({}, form({ ...pkg, max_pax: "5", end_time: "08:00" }));
    expect(Object.keys(wrong.errors ?? {})).toEqual(expect.arrayContaining(["max_pax", "end_time"]));
    await expect(actions.savePackageAction({}, form(pkg))).rejects.toThrow(/REDIRECT \/admin\/packages\/\d+/);
    const { getPackageBySlug } = await import("@/lib/repo/packages");
    const saved = (await getPackageBySlug("test-event"))!;
    expect(saved).toMatchObject({ inclusions: ["A", "B"], occasions: ["birthday", "corporate"], active: true, base_rate: 5000 });
    const dupe = await actions.savePackageAction({}, form(pkg));
    expect(dupe.errors?.slug).toMatch(/already uses/);

    // Manual booking, then a second one and a blackout on the same window are refused.
    const booking = {
      package_id: String(saved.id), kind: "event", date: "2031-05-10", pax: "12", guest_name: "Ana Cruz", mobile: "09184232041",
      email: "", occasion: "birthday", requests: "", source: "phone", status: "confirmed", price_override: "", price_override_note: "",
    };
    await expect(actions.createBookingAction({}, form(booking))).rejects.toThrow(/REDIRECT \/admin\/bookings\/\d+/);
    const { listBookings } = await import("@/lib/repo/bookings");
    const made = (await listBookings())[0];
    expect(made).toMatchObject({ mobile: "+639184232041", status: "confirmed", total: 6000 + 2 * 100, source: "phone" });
    const clash = await actions.createBookingAction({}, form({ ...booking, guest_name: "Second" }));
    expect(clash.ok).toBe(false);
    expect(clash.message).toContain(made.code);
    const blocked = await actions.createBlackoutAction({}, form({ start_at: "2031-05-10T00:00", end_at: "2031-05-10T23:59", reason: "Repairs", source: "maintenance" }));
    expect(blocked.message).toContain(made.code);
    expect((await actions.createBookingAction({}, form({ ...booking, date: "2031-05-11", price_override: "100" }))).errors?.price_override_note).toBeTruthy();
    expect((await actions.createBookingAction({}, form({ ...booking, mobile: "1234" }))).errors?.mobile).toBeTruthy();

    // Status rules surface as messages; payment lowers the balance.
    expect((await actions.moveBookingAction({}, form({ id: String(made.id), to: "completed" }))).ok).toBe(false);
    expect((await actions.cancelBookingAction({}, form({ id: String(made.id), reason: "" }))).errors?.reason).toBeTruthy();
    expect((await actions.recordPaymentAction({}, form({ id: String(made.id), kind: "deposit", amount: "1000", method: "gcash", ref: "", received_at: "2031-05-01T10:00" }))).ok).toBe(true);
    const { getBooking } = await import("@/lib/repo/bookings");
    expect((await getBooking(made.id))!.paid).toBe(1000);

    // The booking detail page renders for a real booking.
    const detail = (await import("@/app/admin/(panel)/bookings/[id]/page")).default;
    const out = await html(detail({ params: Promise.resolve({ id: String(made.id) }), searchParams: sp() }));
    expect(out).toContain(made.code);
    expect(out).toContain("₱5,200"); // balance = 6,200 − 1,000

    // A package with bookings cannot be deleted.
    await actions.deletePackageAction(form({ id: String(saved.id) }));
    expect(await getPackageBySlug("test-event")).not.toBeNull();
  });
});
