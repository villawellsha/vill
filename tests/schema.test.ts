import { describe, expect, it } from "vitest";
import { getSettings } from "@/lib/settings";
import { emptyDb, villaDb } from "./helpers";

describe("schema and base seed", () => {
  it("creates the six packages with their slots exactly as the owner listed them", async () => {
    const db = await villaDb();
    const packages = await db.all("select code, price, min_guests, max_guests, damage_deposit from packages order by sort_order");
    expect(packages).toEqual([
      { code: "fra", price: 10000, min_guests: 40, max_guests: 50, damage_deposit: 5000 },
      { code: "frb", price: 6000, min_guests: 20, max_guests: 30, damage_deposit: 5000 },
      { code: "corp", price: 720, min_guests: 20, max_guests: 50, damage_deposit: 5000 },
      { code: "stay2", price: 400, min_guests: 15, max_guests: 20, damage_deposit: 2000 },
      { code: "stay1", price: 400, min_guests: 10, max_guests: 20, damage_deposit: 2000 },
      { code: "room", price: 1500, min_guests: 2, max_guests: 4, damage_deposit: 1000 },
    ]);
    expect(await db.all("select id from package_slots")).toHaveLength(8);
    expect(await db.all("select id from halls")).toHaveLength(2);
  });

  it("has the starting settings in an empty database", async () => {
    const db = await emptyDb();
    expect(await getSettings(db)).toEqual({
      gcashNumber: "0917 000 0000", gcashName: "Villa Wellsha", depositPercent: 50, fullPaymentDays: 2,
      prepMinutes: 120, guestRoomsTotal: 3, maxDaysAhead: 365,
    });
  });
});
