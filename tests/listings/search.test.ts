import { describe, expect, it } from "vitest";
import { isIsoDate, formatManilaDay } from "@/lib/dates";
import { availabilityText, costLines, lines, mapPoints } from "@/lib/listings/present";
import { hasFilters, parseSearch, searchArgs } from "@/lib/listings/search";
import type { ListingRow, MoveInCost } from "@/lib/supabase/database.types";

describe("search form values", () => {
  it("nothing typed means no filter", () => {
    const parsed = parseSearch({});
    expect(hasFilters(parsed.filters)).toBe(false);
    expect(parsed.problems).toEqual([]);
    expect(searchArgs(parsed.filters)).toEqual({ p_area_slug: null, p_category: null, p_min_centavos: null, p_max_centavos: null, p_move_in: null });
  });

  it("area, type, price range in pesos and move-in date become the search arguments", () => {
    const parsed = parseSearch({ area: "north-side", type: "bed", min: "3,000", max: "4500.50", move_in: "2031-02-01" });
    expect(parsed.problems).toEqual([]);
    expect(searchArgs(parsed.filters)).toEqual({
      p_area_slug: "north-side", p_category: "bed", p_min_centavos: 300_000, p_max_centavos: 450_050, p_move_in: "2031-02-01",
    });
  });

  it("a bad value is dropped with a plain message, and what was typed is kept for the form", () => {
    const parsed = parseSearch({ area: "North Side'; drop", type: "castle", min: "cheap", max: "5000", move_in: "2031-02-30" });
    expect(parsed.filters).toEqual({ area: null, category: null, minCentavos: null, maxCentavos: 500_000, moveIn: null });
    expect(parsed.problems).toHaveLength(4);
    expect(parsed.values.min).toBe("cheap");
  });

  it("a lowest price above the highest is ignored, not silently swapped", () => {
    const parsed = parseSearch({ min: "9000", max: "5000" });
    expect(parsed.filters.minCentavos).toBeNull();
    expect(parsed.filters.maxCentavos).toBeNull();
    expect(parsed.problems[0]).toMatch(/above the highest/);
  });

  it("a repeated parameter uses its first value", () => {
    expect(parseSearch({ type: ["house", "bed"] }).filters.category).toBe("house");
  });
});

describe("dates", () => {
  it("only real calendar dates pass", () => {
    expect(isIsoDate("2031-02-28")).toBe(true);
    expect(isIsoDate("2031-02-30")).toBe(false);
    expect(isIsoDate("31/02/2031")).toBe(false);
  });
  it("a stored date prints the same day whatever the server's time zone", () => {
    expect(formatManilaDay("2031-03-01")).toBe("Mar 1, 2031");
  });
});

describe("listing words", () => {
  it("available now, or available from its date (rule 4)", () => {
    expect(availabilityText({ status: "available", available_from: null })).toBe("Available now");
    expect(availabilityText({ status: "notice", available_from: "2031-03-01" })).toBe("Available from Mar 1, 2031");
  });

  const cost: MoveInCost = {
    monthly_rent_centavos: 1_250_000, deposit_months: 2, advance_months: 1, holding_fee_centavos: 300_000,
    deposit_centavos: 2_500_000, advance_centavos: 1_250_000, first_rent_centavos: 1_250_000, total_centavos: 5_000_000, due_at_move_in_centavos: 4_700_000,
  };

  it("rule 44: the breakdown prints the database's figures: holding fee, deposit, advance, first rent", () => {
    const shown = costLines(cost);
    expect(shown.reserve).toMatchObject({ label: "Holding fee", amount: "₱3,000.00" });
    expect(shown.lines.map((line) => `${line.label}: ${line.amount}`)).toEqual([
      "Deposit: ₱25,000.00",
      "Advance: ₱12,500.00",
      "First month's rent: ₱12,500.00",
      "Total to move in: ₱50,000.00",
      "Less the holding fee already paid: -₱3,000.00",
      "Left to pay at move-in: ₱47,000.00",
    ]);
  });

  it("rule 44: with no holding fee there is no fee line and no subtraction", () => {
    const shown = costLines({ ...cost, holding_fee_centavos: 0, due_at_move_in_centavos: 5_000_000 });
    expect(shown.reserve).toBeNull();
    expect(shown.lines.at(-1)).toMatchObject({ label: "Total to move in", amount: "₱50,000.00" });
  });

  it("inclusions are one item per line", () => {
    expect(lines("Water\n\n  Parking \n")).toEqual(["Water", "Parking"]);
  });

  it("only listings with a map point go on the map; with none there is no map", () => {
    const base = { title: "T", monthly_rent_centavos: 100_000 } as ListingRow;
    const points = mapPoints([
      { ...base, listing_id: "a", latitude: 14.6, longitude: 121.0 },
      { ...base, listing_id: "b", latitude: null, longitude: null },
      // The database driver may hand numeric columns over as text.
      { ...base, listing_id: "c", latitude: "14.7" as unknown as number, longitude: "121.1" as unknown as number },
    ]);
    expect(points.map((point) => point.id)).toEqual(["a", "c"]);
    expect(points[1]).toMatchObject({ latitude: 14.7, longitude: 121.1, href: "/listings/c" });
    expect(mapPoints([{ ...base, listing_id: "b", latitude: null, longitude: null }])).toEqual([]);
  });
});
