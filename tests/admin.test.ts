import { describe, expect, it } from "vitest";
import { getProductBySlug, listProducts } from "@/lib/catalog";
import { clearFailures, lockedMinutes, recordFailure } from "@/lib/lockout";
import { getOrderByCode, placeOrder } from "@/lib/orders";
import { getAdminProduct, removeProduct, saveProduct, slugify } from "@/lib/products-admin";
import { createSessionToken, SESSION_SECONDS, verifySessionToken } from "@/lib/session";
import { getSettings, saveSettings } from "@/lib/settings";
import { checkout, count, stockOf, testDb } from "./helpers";

const t = testDb();

const product = (over: Record<string, unknown> = {}) => ({
  id: null,
  name: "Pili Nut Brittle",
  slug: "pili-nut-brittle",
  category: "Pantry",
  description: "Crunchy.",
  details: "",
  howToUse: "",
  price: 250,
  compareAt: null,
  images: ["https://images.unsplash.com/photo-1?w=1200"],
  featured: false,
  active: true,
  hero: false,
  variants: [
    { id: null, name: "100 g", sku: "PNB-100", stock: 10, active: true },
    { id: null, name: "250 g", sku: "PNB-250", stock: 4, active: true },
  ],
  ...over,
});

describe("products management (spec 6.9)", () => {
  it("creates a product with variants and shows it in the shop", async () => {
    const id = await saveProduct(t.db, product());
    const saved = (await getAdminProduct(t.db, id))!;
    expect(saved.variants.map((v) => [v.name, v.stock])).toEqual([["100 g", 10], ["250 g", 4]]);
    expect((await listProducts(t.db)).map((p) => p.slug)).toEqual(["pili-nut-brittle"]);
    expect(slugify("  Wild Forest Honey! (250 g) ")).toBe("wild-forest-honey-250-g");
    expect(slugify("Piña Colada")).toBe("pina-colada");
  });

  it("keeps slugs unique and validates prices, variants and image URLs", async () => {
    await saveProduct(t.db, product());
    await expect(saveProduct(t.db, product({ name: "Copy" }))).rejects.toThrow(/slug/i);
    await expect(saveProduct(t.db, product({ slug: "Bad Slug" }))).rejects.toThrow();
    await expect(saveProduct(t.db, product({ slug: "b", price: 0 }))).rejects.toThrow();
    await expect(saveProduct(t.db, product({ slug: "c", price: 100, compareAt: 100 }))).rejects.toThrow();
    await expect(saveProduct(t.db, product({ slug: "d", variants: [] }))).rejects.toThrow();
    await expect(saveProduct(t.db, product({ slug: "e", images: ["javascript:alert(1)"] }))).rejects.toThrow();
    await expect(saveProduct(t.db, product({ slug: "f", variants: [{ id: null, name: "A", sku: "", stock: -1, active: true }] }))).rejects.toThrow();
    expect(await count(t.db, "products")).toBe(1);
  });

  it("editing the price and name does not change a past order (acceptance)", async () => {
    const id = await saveProduct(t.db, product());
    const before = (await getAdminProduct(t.db, id))!;
    const placed = await placeOrder(t.db, checkout([{ variantId: before.variants[0].id, qty: 2 }]));
    if (!placed.ok) throw new Error(placed.message);
    await saveProduct(t.db, { ...before, name: "New name", price: 999, variants: before.variants.map((v) => ({ ...v, name: `${v.name} new`, stock: v.stock })) });
    const order = (await getOrderByCode(t.db, placed.code))!;
    expect(order.items[0]).toMatchObject({ name_snapshot: "Pili Nut Brittle", variant_snapshot: "100 g", price_snapshot: 250 });
    expect([order.subtotal, order.total]).toEqual([500, 600]);
    expect((await getProductBySlug(t.db, "pili-nut-brittle"))!.price).toBe(999);
  });

  it("saving the form does not undo an order placed while it was open", async () => {
    const id = await saveProduct(t.db, product());
    const opened = (await getAdminProduct(t.db, id))!; // stock 10 and 4
    await placeOrder(t.db, checkout([{ variantId: opened.variants[0].id, qty: 3 }])); // now 7
    // The editor changes nothing on the first variant and adds 6 to the second.
    await saveProduct(t.db, { ...opened, variants: [{ ...opened.variants[0], stockWas: 10 }, { ...opened.variants[1], stock: 10, stockWas: 4 }] });
    expect(await stockOf(t.db, opened.variants[0].id)).toBe(7);
    expect(await stockOf(t.db, opened.variants[1].id)).toBe(10);
    // Lowering by more than is left stops at zero.
    await saveProduct(t.db, { ...opened, variants: [{ ...opened.variants[0], stock: 0, stockWas: 10 }, { ...opened.variants[1], stock: 10, stockWas: 10 }] });
    expect(await stockOf(t.db, opened.variants[0].id)).toBe(0);
  });

  it("switches off a removed variant that was ordered, deletes one that never was", async () => {
    const id = await saveProduct(t.db, product());
    const saved = (await getAdminProduct(t.db, id))!;
    const placed = await placeOrder(t.db, checkout([{ variantId: saved.variants[0].id, qty: 1 }]));
    expect(placed.ok).toBe(true);
    await saveProduct(t.db, { ...saved, variants: [{ id: null, name: "500 g", sku: "", stock: 3, active: true }] });
    const after = (await getAdminProduct(t.db, id))!;
    expect(after.variants.map((v) => [v.name, v.active])).toEqual([["100 g", false], ["500 g", true]]);
    expect((await getProductBySlug(t.db, "pili-nut-brittle"))!.variants.map((v) => v.name)).toEqual(["500 g"]);
    // A variant id from another product is refused.
    const other = await saveProduct(t.db, product({ slug: "other", name: "Other" }));
    const otherVariant = (await getAdminProduct(t.db, other))!.variants[0];
    await expect(saveProduct(t.db, { ...after, variants: [{ ...otherVariant }] })).rejects.toThrow();
  });

  it("delete hides a product that appears in an order and removes one that does not", async () => {
    const ordered = await saveProduct(t.db, product());
    const fresh = await saveProduct(t.db, product({ slug: "fresh", name: "Fresh", hero: true }));
    expect((await getSettings(t.db)).heroProductId).toBe(fresh);
    const v = (await getAdminProduct(t.db, ordered))!.variants[0];
    await placeOrder(t.db, checkout([{ variantId: v.id, qty: 1 }]));
    expect(await removeProduct(t.db, ordered)).toBe("hidden");
    expect(await removeProduct(t.db, fresh)).toBe("deleted");
    expect(await count(t.db, "products")).toBe(1);
    expect((await getAdminProduct(t.db, ordered))!.active).toBe(false);
    expect(await listProducts(t.db)).toHaveLength(0);
    expect((await getSettings(t.db)).heroProductId).toBeNull();
    // A hidden product can no longer be ordered.
    expect((await placeOrder(t.db, checkout([{ variantId: v.id, qty: 1 }]))).ok).toBe(false);
    expect(await stockOf(t.db, v.id)).toBe(9);
  });
});

describe("settings (spec 6.10)", () => {
  const form = { free_shipping_threshold: "2,000", gcash_number: "0918 111 2222", gcash_name: "Juan D.", shipping_fee_ncr: "80", shipping_fee_luzon: "₱160", shipping_fee_vismin: "220", low_stock_threshold: "3" };
  it("saves and applies new shipping settings to the next order", async () => {
    await saveSettings(t.db, form);
    expect(await getSettings(t.db)).toMatchObject({ freeShippingThreshold: 2000, gcashNumber: "0918 111 2222", gcashName: "Juan D.", shippingFee: { ncr: 80, luzon: 160, vismin: 220 }, lowStockThreshold: 3 });
    const id = await saveProduct(t.db, product({ price: 1600 }));
    const v = (await getAdminProduct(t.db, id))!.variants[0];
    const placed = await placeOrder(t.db, checkout([{ variantId: v.id, qty: 1 }]));
    if (!placed.ok) throw new Error(placed.message);
    expect((await getOrderByCode(t.db, placed.code))!.shipping_fee).toBe(80);
  });
  it("rejects bad values and changes nothing", async () => {
    for (const bad of [{ shipping_fee_ncr: "-5" }, { free_shipping_threshold: "abc" }, { gcash_number: "12345" }, { gcash_name: " " }, { low_stock_threshold: "1.5" }]) {
      await expect(saveSettings(t.db, { ...form, ...bad })).rejects.toThrow();
    }
    expect((await getSettings(t.db)).freeShippingThreshold).toBe(1500);
  });
});

describe("admin login (spec 6 auth)", () => {
  it("signs a 7-day session and rejects tampered or expired tokens", async () => {
    const now = Date.now();
    const token = await createSessionToken("secret-one", now);
    expect(await verifySessionToken(token, "secret-one", now)).toBe(true);
    expect(await verifySessionToken(token, "secret-two", now)).toBe(false);
    expect(await verifySessionToken(token, "secret-one", now + SESSION_SECONDS * 1000 - 1000)).toBe(true);
    expect(await verifySessionToken(token, "secret-one", now + SESSION_SECONDS * 1000 + 1000)).toBe(false);
    const [expires, signature] = token.split(".");
    expect(await verifySessionToken(`${Number(expires) + 1}.${signature}`, "secret-one", now)).toBe(false);
    for (const junk of [undefined, "", "abc", "1.2.3", `${expires}.zz`]) expect(await verifySessionToken(junk, "secret-one", now)).toBe(false);
    expect(SESSION_SECONDS).toBe(7 * 24 * 60 * 60);
  });

  it("locks an IP for 15 minutes after five failures", async () => {
    const now = new Date("2026-12-14T00:00:00Z");
    for (let i = 0; i < 4; i++) await recordFailure(t.db, "1.2.3.4", now);
    expect(await lockedMinutes(t.db, "1.2.3.4", now)).toBe(0);
    await recordFailure(t.db, "1.2.3.4", now);
    expect(await lockedMinutes(t.db, "1.2.3.4", now)).toBe(15);
    expect(await lockedMinutes(t.db, "5.6.7.8", now)).toBe(0);
    expect(await lockedMinutes(t.db, "1.2.3.4", new Date(now.getTime() + 14 * 60000))).toBe(1);
    const later = new Date(now.getTime() + 15 * 60000 + 1);
    expect(await lockedMinutes(t.db, "1.2.3.4", later)).toBe(0);
    await recordFailure(t.db, "1.2.3.4", later);
    expect(await lockedMinutes(t.db, "1.2.3.4", later)).toBe(0);
    await clearFailures(t.db, "1.2.3.4");
    expect(await count(t.db, "login_attempts")).toBe(0);
  });
});
