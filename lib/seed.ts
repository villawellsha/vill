// Placeholder data so a fresh install has something to look at. The item list
// is a TYPICAL example, not the villa's real stock; every supplier and person
// named here is made up. The owner replaces it after `npm run db:empty`.
//
// All stock is generated through the posting functions in lib/stock.ts (with
// the seed-only timestamp option), so the ledger and the cache agree from the
// start. A fixed random seed makes every fresh database identical.
import { addDays, manilaPeriod, manilaToIso } from "./dates";
import { setMeta, transaction, type Db } from "./db-core";
import { manilaToday } from "./dates";
import { createItem } from "./items";
import { applyBookingEvent } from "./bookings";
import { readSuiteConfig } from "./suite/config";
import { DEMO_OWNER, DEMO_SHOP_ITEMS, DEMO_STAFF, demoBookings } from "./suite-demo";
import { checkLedger, postAdjustment, postCostCorrection, postCount, postReceipt, postUse, saveCountLine, startCount, type PurposeCode } from "./stock";
import type { Actor, Kind } from "./types";

function mulberry32(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PLAIN_OWNER: Actor = { role: "owner", name: "Carmela" };
const PLAIN_STAFF: Actor[] = [
  { role: "staff", name: "Jun" },
  { role: "staff", name: "Liza" },
  { role: "staff", name: "Paolo" },
];

export type SeedOptions = {
  /**
   * `npm run suite:demo` (SPEC-07 section 7): the same placeholder stock, but
   * with hr's fictional staff as the names on movements, the booking system's
   * sample bookings as the references on uses, and three items sold in the
   * shop with the shop variants' SKUs and quantities.
   */
  demo?: boolean;
};

const UNITS = ["pc", "pack", "box", "bottle", "roll", "kg", "L", "gal", "tank", "set"];
/** Weighed or poured: these keep decimals. Every other unit is counted in whole numbers. */
const DECIMAL_UNITS = ["kg", "L", "gal"];
const SUPPLIERS = [
  { name: "Sample Sari-Sari Wholesale (fictional)", contact: "0900 000 0001 · orders@sample-wholesale.example" },
  { name: "Demo Pool and Cleaning Depot (fictional)", contact: "0900 000 0002 · sales@demo-depot.example" },
  { name: "Placeholder Linen and Events Supply (fictional)", contact: "0900 000 0003 · hello@placeholder-linen.example" },
];

type Plan = {
  name: string; unit: string; open: number; cost: number; min: number; note?: string;
  /** Consumables: chance of a use on a day, the quantity range, the step, and where it goes. Absent = never used. */
  use?: { chance: number; lo: number; hi: number; step: number; purposes: PurposeCode[] };
  /** Ends the period at this quantity, at or below the minimum. */
  endAt?: number;
};
type Category = { name: string; prefix: string; kind: Kind; supplier: number; items: Plan[] };

const CATEGORIES: Category[] = [
  {
    name: "Guest Amenities", prefix: "AMN", kind: "consumable", supplier: 0,
    items: [
      { name: "Shampoo Sachet", unit: "pc", open: 400, cost: 3.25, min: 100, note: "Amenities cabinet, top shelf", use: { chance: 0.85, lo: 6, hi: 24, step: 1, purposes: ["guest_rooms"] } },
      { name: "Bath Soap Bar", unit: "pc", open: 300, cost: 8.5, min: 80, note: "Amenities cabinet, top shelf", use: { chance: 0.8, lo: 4, hi: 16, step: 1, purposes: ["guest_rooms"] } },
      { name: "Tissue Roll", unit: "roll", open: 240, cost: 11.75, min: 60, use: { chance: 0.6, lo: 4, hi: 12, step: 1, purposes: ["guest_rooms", "event", "cleaning"] } },
      { name: "Bottled Water 500 mL", unit: "bottle", open: 480, cost: 7.2, min: 120, note: "Stockroom floor, by the door", use: { chance: 0.75, lo: 12, hi: 48, step: 6, purposes: ["guest_rooms", "event"] } },
      { name: "Dental Kit", unit: "set", open: 150, cost: 14.5, min: 40, use: { chance: 0.45, lo: 2, hi: 8, step: 1, purposes: ["guest_rooms"] } },
      { name: "Cotton Buds Pack", unit: "pack", open: 60, cost: 18, min: 10 },
    ],
  },
  {
    name: "Cleaning Supplies", prefix: "CLN", kind: "consumable", supplier: 1,
    items: [
      { name: "Dishwashing Liquid", unit: "L", open: 20, cost: 92.5, min: 5, use: { chance: 0.5, lo: 0.25, hi: 1, step: 0.25, purposes: ["kitchen", "cleaning", "event"] } },
      { name: "Floor Cleaner", unit: "gal", open: 8, cost: 265, min: 2, use: { chance: 0.3, lo: 0.25, hi: 0.5, step: 0.25, purposes: ["cleaning"] } },
      { name: "Trash Bags Large", unit: "pack", open: 40, cost: 68, min: 10, use: { chance: 0.4, lo: 1, hi: 3, step: 1, purposes: ["cleaning", "event"] } },
      { name: "Powder Detergent", unit: "kg", open: 25, cost: 118.4, min: 6, note: "Laundry area, sealed bin", use: { chance: 0.45, lo: 0.5, hi: 1.5, step: 0.25, purposes: ["cleaning"] } },
      { name: "Bleach", unit: "L", open: 12, cost: 54.75, min: 3, use: { chance: 0.3, lo: 0.25, hi: 0.75, step: 0.25, purposes: ["cleaning", "pool"] }, endAt: 2 },
      { name: "Scrub Sponge", unit: "pc", open: 36, cost: 15.5, min: 6 },
    ],
  },
  {
    name: "Pool", prefix: "POL", kind: "consumable", supplier: 1,
    items: [
      { name: "Chlorine Granules", unit: "kg", open: 30, cost: 285, min: 8, note: "Pump room, keep dry", use: { chance: 0.7, lo: 0.5, hi: 1.5, step: 0.25, purposes: ["pool"] } },
      { name: "Pool Test Strips", unit: "box", open: 6, cost: 420, min: 2, use: { chance: 0.06, lo: 1, hi: 1, step: 1, purposes: ["pool"] } },
      { name: "pH Minus", unit: "kg", open: 10, cost: 165, min: 3, use: { chance: 0.25, lo: 0.25, hi: 0.75, step: 0.25, purposes: ["pool"] }, endAt: 1.5 },
      { name: "Algaecide", unit: "L", open: 6, cost: 380, min: 1 },
      { name: "Pool Clarifier", unit: "L", open: 5, cost: 340, min: 1, use: { chance: 0.08, lo: 0.25, hi: 0.5, step: 0.25, purposes: ["pool"] } },
      { name: "Pool Filter Sand", unit: "kg", open: 50, cost: 22, min: 10 },
    ],
  },
  {
    name: "Kitchen and Coffee", prefix: "KIT", kind: "consumable", supplier: 0,
    items: [
      { name: "Ground Coffee", unit: "kg", open: 8, cost: 640, min: 2, use: { chance: 0.8, lo: 0.1, hi: 0.4, step: 0.05, purposes: ["kitchen", "event"] } },
      { name: "White Sugar", unit: "kg", open: 10, cost: 88, min: 3, use: { chance: 0.5, lo: 0.25, hi: 0.5, step: 0.25, purposes: ["kitchen"] } },
      { name: "Coffee Creamer", unit: "pack", open: 30, cost: 56.5, min: 8, use: { chance: 0.4, lo: 1, hi: 2, step: 1, purposes: ["kitchen", "event"] } },
      { name: "Paper Cups 8 oz", unit: "pack", open: 40, cost: 42, min: 10, use: { chance: 0.4, lo: 1, hi: 3, step: 1, purposes: ["event", "kitchen"] }, endAt: 0 },
      { name: "LPG Tank 11 kg", unit: "tank", open: 3, cost: 1180, min: 1, note: "Outdoor cage behind the kitchen", use: { chance: 0.07, lo: 1, hi: 1, step: 1, purposes: ["kitchen"] }, endAt: 1 },
      { name: "Tea Bags", unit: "box", open: 12, cost: 95, min: 2, use: { chance: 0.15, lo: 1, hi: 1, step: 1, purposes: ["kitchen"] } },
    ],
  },
  {
    name: "Linens", prefix: "LIN", kind: "reusable", supplier: 2,
    items: [
      { name: "Bath Towel", unit: "pc", open: 80, cost: 245, min: 60, note: "Linen closet, shelf 1" },
      { name: "Bed Sheet Queen", unit: "pc", open: 40, cost: 520, min: 30, note: "Linen closet, shelf 2" },
      { name: "Pillowcase", unit: "pc", open: 60, cost: 85, min: 60, note: "Linen closet, shelf 2" },
      { name: "Tablecloth Round", unit: "pc", open: 24, cost: 380, min: 18, note: "Linen closet, shelf 3" },
      { name: "Hand Towel", unit: "pc", open: 60, cost: 75, min: 40, note: "Linen closet, shelf 1" },
      { name: "Blanket", unit: "pc", open: 20, cost: 890, min: 16 },
    ],
  },
  {
    name: "Event Equipment", prefix: "EVT", kind: "reusable", supplier: 2,
    items: [
      { name: "Monobloc Chair", unit: "pc", open: 120, cost: 350, min: 100, note: "Function hall storage" },
      { name: "Round Table 10-Seater", unit: "pc", open: 12, cost: 2850, min: 10, note: "Function hall storage" },
      { name: "Drinking Glass", unit: "pc", open: 150, cost: 32.5, min: 180, note: "Pantry, crates A to C" },
      { name: "Serving Tray", unit: "pc", open: 20, cost: 275, min: 12 },
      { name: "Chafing Dish", unit: "set", open: 8, cost: 1950, min: 6 },
      { name: "Dinner Plate", unit: "pc", open: 150, cost: 48, min: 120, note: "Pantry, crates D to F" },
    ],
  },
];

const q = (units: number) => Math.round(units * 1000);

/**
 * Loads the placeholder data. `today` is the Manila date of seeding: the 60
 * days of movements end yesterday. Fails loudly if the ledger does not match
 * the cache or the number of low-stock items is not exactly 6.
 */
export async function seed(db: Db, today: string = manilaToday(), options: SeedOptions = {}): Promise<void> {
  const demo = options.demo === true;
  const OWNER: Actor = demo ? { role: "owner", name: DEMO_OWNER } : PLAIN_OWNER;
  const STAFF: Actor[] = demo ? DEMO_STAFF.map((name) => ({ role: "staff", name })) : PLAIN_STAFF;
  await transaction(db, async (t) => {
    const rand = mulberry32(20261213);
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(rand() * list.length)];
    const staff = () => pick(STAFF);
    const day = (offset: number, time: string) => manilaToIso(addDays(today, offset), time);

    const unitIds = new Map<string, number>();
    for (const name of UNITS) unitIds.set(name, (await t.get<{ id: number }>("insert into units (name, whole_only) values ($1, $2) returning id", [name, !DECIMAL_UNITS.includes(name)]))!.id);
    const supplierIds: number[] = [];
    for (const s of SUPPLIERS) supplierIds.push((await t.get<{ id: number }>("insert into suppliers (name, contact) values ($1, $2) returning id", [s.name, s.contact]))!.id);

    type Live = Plan & { id: number; qty: number; kind: Kind; supplier: number };
    const live: Live[] = [];
    const byName = (name: string) => live.find((i) => i.name === name)!;
    const linensCategory = { id: 0 };

    // Day −60: the items, then one opening receipt per category.
    for (const category of CATEGORIES) {
      const categoryId = (await t.get<{ id: number }>("insert into categories (name) values ($1) returning id", [category.name]))!.id;
      if (category.name === "Linens") linensCategory.id = categoryId;
      const added: Live[] = [];
      for (const [index, plan] of category.items.entries()) {
        const id = await createItem(
          t, OWNER,
          { sku: `${category.prefix}-${String(index + 1).padStart(4, "0")}`, name: plan.name, categoryId, unitId: unitIds.get(plan.unit)!, kind: category.kind, minOnHand: q(plan.min), storageNote: plan.note ?? null },
          { seedAt: day(-60, "07:30:00") },
        );
        added.push({ ...plan, id, qty: q(plan.open), kind: category.kind, supplier: supplierIds[category.supplier] });
      }
      await postReceipt(
        t, OWNER,
        { refNo: "OPENING", note: "Opening balance", lines: added.map((i) => ({ itemId: i.id, qty: i.qty, unitCost: i.cost })) },
        { seedAt: day(-60, `08:${String(CATEGORIES.indexOf(category) * 5).padStart(2, "0")}:00`) },
      );
      live.push(...added);
    }

    // Demo only: what the booking system would have told us, and the shop goods.
    const demoBookingOn = new Map<number, string>();
    if (demo) {
      for (const booking of demoBookings(today)) {
        const type = booking.status === "completed" ? "booking.completed" : booking.status === "cancelled" ? "booking.cancelled" : "booking.confirmed";
        await applyBookingEvent(t, type, booking, day(-60, "06:00:00"));
        const offset = Math.round((Date.parse(booking.date) - Date.parse(today)) / 86400000);
        // The most recent finished booking is left without a use, so its reminder shows on the home screen.
        if (booking.status === "completed" && offset < -3) demoBookingOn.set(offset, booking.code);
      }
      // The shop already holds these quantities: load them without telling it (no links during the seed).
      const quiet = { config: readSuiteConfig("stock", {}) };
      const categoryId = (await t.get<{ id: number }>("insert into categories (name) values ('Shop Goods') returning id"))!.id;
      const lines: { itemId: number; qty: number; unitCost: number }[] = [];
      for (const item of DEMO_SHOP_ITEMS) {
        const id = await createItem(
          t, OWNER,
          { sku: item.sku, name: item.name, categoryId, unitId: unitIds.get("pc")!, kind: "consumable", minOnHand: q(item.min), storageNote: "Shop shelf, stockroom", soldInShop: true },
          { seedAt: day(-60, "07:40:00"), suite: quiet },
        );
        lines.push({ itemId: id, qty: q(item.quantity), unitCost: item.cost });
      }
      await postReceipt(t, OWNER, { supplierId: supplierIds[0], refNo: "OPENING", note: "Opening balance", lines }, { seedAt: day(-60, "08:40:00"), suite: quiet });
    }

    let receiptNo = 4100;
    let bookingNo = 1;
    for (let offset = -59; offset <= -1; offset++) {
      // 07:xx — restock what is getting close to its minimum, at a slightly different cost each time.
      const restock = new Map<number, { itemId: number; qty: number; unitCost: number }[]>();
      for (const item of live) {
        if (!item.use || item.qty > item.min * 1600) continue;
        if (item.endAt !== undefined && offset > -14) continue; // these are left to run low
        const qty = q(Math.max(1, Math.round(item.open * 0.6)));
        const unitCost = Math.round(item.cost * (0.97 + rand() * 0.09) * 100) / 100;
        restock.set(item.supplier, [...(restock.get(item.supplier) ?? []), { itemId: item.id, qty, unitCost }]);
        item.qty += qty;
      }
      let minute = 5;
      for (const [supplierId, lines] of restock) {
        await postReceipt(t, rand() < 0.5 ? OWNER : staff(), { supplierId, refNo: `SI-${receiptNo++}`, lines }, { seedAt: day(offset, `07:${String(minute).padStart(2, "0")}:00`) });
        minute += 10;
      }

      // Planned events, in time order with the day's other postings.
      if (offset === -40) {
        await postReceipt(t, OWNER, { supplierId: supplierIds[2], refNo: `SI-${receiptNo++}`, note: "Extra sets for the peak season",
          lines: [{ itemId: byName("Bath Towel").id, qty: q(20), unitCost: 252.5 }, { itemId: byName("Bed Sheet Queen").id, qty: q(10), unitCost: 534.75 }] }, { seedAt: day(offset, "08:20:00") });
      }
      if (offset === -33) {
        await postReceipt(t, OWNER, { supplierId: supplierIds[2], refNo: `SI-${receiptNo++}`,
          lines: [{ itemId: byName("Monobloc Chair").id, qty: q(20), unitCost: 362 }, { itemId: byName("Drinking Glass").id, qty: q(30), unitCost: 34.25 }, { itemId: byName("Dinner Plate").id, qty: q(30), unitCost: 49.6 }] }, { seedAt: day(offset, "08:20:00") });
      }
      if (offset === -21) {
        // Typed with the wrong price on purpose; corrected the next day.
        const tea = byName("Tea Bags");
        await postReceipt(t, STAFF[1], { supplierId: supplierIds[0], refNo: `SI-${receiptNo++}`, lines: [{ itemId: tea.id, qty: q(6), unitCost: 985 }] }, { seedAt: day(offset, "08:20:00") });
        tea.qty += q(6);
      }
      if (offset === -20) {
        await postCostCorrection(t, OWNER, { itemId: byName("Tea Bags").id, newCost: 96.35, reason: "Receipt typed as 985 instead of 98.50" }, { seedAt: day(offset, "08:25:00") });
      }

      // 09:00 onwards — the day's uses, one document per purpose.
      const uses = new Map<PurposeCode, { itemId: number; qty: number }[]>();
      const lastDay = offset === -1;
      for (const item of live) {
        if (!item.use) continue;
        if (lastDay && item.endAt !== undefined) {
          // Run this one down to its planned ending quantity.
          const qty = item.qty - q(item.endAt);
          if (qty > 0) {
            const purpose = item.use.purposes[0];
            uses.set(purpose, [...(uses.get(purpose) ?? []), { itemId: item.id, qty }]);
            item.qty -= qty;
          }
          continue;
        }
        if (rand() >= item.use.chance) continue;
        const steps = Math.round((item.use.hi - item.use.lo) / item.use.step);
        const qty = q(item.use.lo + Math.floor(rand() * (steps + 1)) * item.use.step);
        const purpose: PurposeCode = rand() < 0.04 ? "other" : pick(item.use.purposes);
        if (item.qty - qty <= q(item.min)) continue; // never dips to the minimum by chance
        uses.set(purpose, [...(uses.get(purpose) ?? []), { itemId: item.id, qty }]);
        item.qty -= qty;
      }
      let hour = 9;
      for (const [purpose, lines] of uses) {
        const booking = (purpose === "guest_rooms" || purpose === "event") && rand() < 0.4;
        const at = day(offset, `${String(hour).padStart(2, "0")}:${String(Math.floor(rand() * 60)).padStart(2, "0")}:00`);
        await postUse(
          t, rand() < 0.1 ? OWNER : staff(),
          {
            purpose, purposeText: purpose === "other" ? "Staff pantry" : null, lines,
            // Plain seed: made-up free-text codes. Demo: the booking held that day, when there was one.
            refNo: demo
              ? (purpose === "guest_rooms" || purpose === "event" ? demoBookingOn.get(offset) ?? null : null)
              : booking ? `VW-${manilaPeriod(at)}-${String(bookingNo++).padStart(4, "0")}` : null,
          },
          { seedAt: at },
        );
        hour += 1;
      }

      // Afternoon events.
      if (offset === -14) {
        const session = await startCount(t, STAFF[1], { scope: "category", categoryId: linensCategory.id }, { seedAt: day(offset, "15:00:00") });
        const counted: [string, number][] = [["Bath Towel", 97], ["Bed Sheet Queen", 49], ["Pillowcase", 56], ["Tablecloth Round", 24], ["Hand Towel", 62], ["Blanket", 20]];
        for (const [name, actual] of counted) await saveCountLine(t, session.sessionId, byName(name).id, q(actual));
        await postCount(t, STAFF[1], session.sessionId, { seedAt: day(offset, "16:10:00") });
      }
      if (offset === -9) {
        await postAdjustment(t, OWNER, { itemId: byName("Drinking Glass").id, qtyDelta: q(-6), reason: "damaged", note: "Broken during a reception" }, { seedAt: day(offset, "17:30:00") });
      }
      if (offset === -6) {
        await postAdjustment(t, OWNER, { itemId: byName("Tablecloth Round").id, qtyDelta: q(-1), reason: "retired", note: "Stained beyond cleaning" }, { seedAt: day(offset, "17:30:00") });
      }
    }

    await setMeta(t, "seeded", "1");

    // Fail loudly rather than ship data that cannot be trusted.
    const diffs = await checkLedger(t);
    if (diffs.length > 0) throw new Error(`Seed failed: the ledger does not match the cache for ${diffs.map((d) => d.sku).join(", ")}.`);
    const low = await t.all<{ sku: string; qty: number; kind: Kind }>("select sku, qty, kind from items where active and qty <= min_on_hand order by sku");
    const zero = low.filter((i) => i.qty === 0).length;
    if (low.length !== 6 || zero !== 1 || !low.some((i) => i.kind === "reusable")) {
      throw new Error(`Seed failed: expected exactly 6 low-stock items (one at zero, at least one reusable) but got ${low.length} (${low.map((i) => `${i.sku}=${i.qty}`).join(", ")}).`);
    }
  });
}
