import { describe, expect, it } from "vitest";
import { cartLines, getHeroProduct, getProductBySlug, listCategories, listProducts, relatedProducts } from "@/lib/catalog";
import { seed } from "@/lib/seed";
import { getSettings } from "@/lib/settings";
import { addProduct, testDb } from "./helpers";

const t = testDb();

describe("catalogue", () => {
  it("filters by category, searches by name and sorts by price", async () => {
    await seed(t.db);
    expect(await listProducts(t.db)).toHaveLength(12);
    const sips = await listProducts(t.db, { category: "Sips" });
    expect(sips).toHaveLength(4);
    expect((await listProducts(t.db, { q: "COCONUT" })).map((p) => p.slug).sort()).toEqual(["coconut-body-lotion", "coconut-milk-soap", "cold-pressed-coconut-oil"]);
    expect(await listProducts(t.db, { q: "100%" })).toHaveLength(0);
    const up = (await listProducts(t.db, { sort: "price-asc" })).map((p) => p.price);
    expect(up).toEqual([...up].sort((a, b) => a - b));
    const down = (await listProducts(t.db, { sort: "price-desc" })).map((p) => p.price);
    expect(down).toEqual([...down].sort((a, b) => b - a));
    expect((await listProducts(t.db))[0].slug).toBe("wild-forest-honey");
  });

  it("marks a product sold out only when every active variant is at zero", async () => {
    await seed(t.db);
    const cards = await listProducts(t.db);
    expect(cards.filter((p) => p.soldOut).map((p) => p.slug)).toEqual(["sampaguita-soy-candle"]);
    const soap = (await getProductBySlug(t.db, "coconut-milk-soap"))!;
    expect(soap.soldOut).toBe(false);
    expect(soap.variants.find((v) => v.name === "Oatmeal")!.stock).toBe(0);
  });

  it("hides inactive products and variants, and offers three related products", async () => {
    await seed(t.db);
    await t.db.run("update products set active = false where slug = 'barako-coffee'");
    expect(await getProductBySlug(t.db, "barako-coffee")).toBeNull();
    expect(await listProducts(t.db)).toHaveLength(11);
    const honey = (await getProductBySlug(t.db, "wild-forest-honey"))!;
    const related = await relatedProducts(t.db, honey);
    expect(related).toHaveLength(3);
    expect(related.every((p) => p.category === "Pantry" && p.slug !== honey.slug)).toBe(true);
    expect((await listCategories(t.db)).map((c) => [c.name, c.count])).toEqual([["Pantry", 4], ["Sips", 3], ["Bath & Body", 4]]);
  });

  it("picks the hero product from settings, then falls back", async () => {
    expect(await getHeroProduct(t.db, null)).toBeNull();
    await seed(t.db);
    const settings = await getSettings(t.db);
    expect((await getHeroProduct(t.db, settings.heroProductId))!.slug).toBe("wild-forest-honey");
    await t.db.run("update products set active = false where slug = 'wild-forest-honey'");
    expect((await getHeroProduct(t.db, settings.heroProductId))!.slug).toBe("tablea-tsokolate");
  });

  it("gives cart lines current price and stock and leaves out what is no longer sold", async () => {
    const a = await addProduct(t.db, { name: "Honey", price: 450, variants: [{ name: "250 g", stock: 3 }, { name: "Old", stock: 9, active: false }] });
    const off = await addProduct(t.db, { active: false });
    const lines = await cartLines(t.db, [a.variantIds[0], a.variantIds[1], off.variantIds[0], 9999, a.variantIds[0]]);
    expect(lines).toEqual([{ variantId: a.variantIds[0], slug: expect.any(String), productName: "Honey", variantName: "250 g", price: 450, image: null, stock: 3 }]);
    expect(await cartLines(t.db, [])).toEqual([]);
  });
});
