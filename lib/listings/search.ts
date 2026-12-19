import { isIsoDate } from "@/lib/dates";
import { pesosToCentavos } from "@/lib/money";
import type { ListingCategory } from "@/lib/supabase/database.types";

/** SPEC §6.1: search by area, type (house, commercial, bed), price range and move-in date. */

export const CATEGORIES = ["house", "commercial", "bed"] as const satisfies readonly ListingCategory[];
export const CATEGORY_LABELS: Record<ListingCategory, string> = {
  house: "House, apartment or room",
  commercial: "Commercial space",
  bed: "Bed in a shared room",
};

export type SearchFilters = {
  area: string | null;
  category: ListingCategory | null;
  minCentavos: number | null;
  maxCentavos: number | null;
  moveIn: string | null;
};

export type ParsedSearch = {
  filters: SearchFilters;
  /** What was typed, to put back in the form. */
  values: { area: string; type: string; min: string; max: string; move_in: string };
  /** Plain messages for values that were ignored. */
  problems: string[];
};

type Raw = Record<string, string | string[] | undefined>;

function one(raw: Raw, name: string): string {
  const value = raw[name];
  return (Array.isArray(value) ? value[0] : value)?.trim().slice(0, 100) ?? "";
}

/** The address bar is typed by anyone: every value is checked, and a bad one is dropped with a message. */
export function parseSearch(raw: Raw): ParsedSearch {
  const values = { area: one(raw, "area"), type: one(raw, "type"), min: one(raw, "min"), max: one(raw, "max"), move_in: one(raw, "move_in") };
  const problems: string[] = [];
  const filters: SearchFilters = { area: null, category: null, minCentavos: null, maxCentavos: null, moveIn: null };

  if (values.area) {
    if (/^[a-z0-9]+(-[a-z0-9]+)*$/.test(values.area)) filters.area = values.area;
    else problems.push("That area is not one we know, so all areas are shown.");
  }
  if (values.type) {
    if ((CATEGORIES as readonly string[]).includes(values.type)) filters.category = values.type as ListingCategory;
    else problems.push("That type is not one we know, so all types are shown.");
  }
  for (const [name, key] of [["min", "minCentavos"], ["max", "maxCentavos"]] as const) {
    if (!values[name]) continue;
    const centavos = pesosToCentavos(values[name]);
    if (centavos === null) problems.push(`The ${name === "min" ? "lowest" : "highest"} price was not an amount in pesos, so it was ignored.`);
    else filters[key] = centavos;
  }
  if (filters.minCentavos !== null && filters.maxCentavos !== null && filters.minCentavos > filters.maxCentavos) {
    problems.push("The lowest price is above the highest price, so the price range was ignored.");
    filters.minCentavos = null;
    filters.maxCentavos = null;
  }
  if (values.move_in) {
    if (isIsoDate(values.move_in)) filters.moveIn = values.move_in;
    else problems.push("The move-in date was not a date, so it was ignored.");
  }
  return { filters, values, problems };
}

export function hasFilters(filters: SearchFilters): boolean {
  return Object.values(filters).some((value) => value !== null);
}

/** Arguments of rentals.search_listings(). */
export function searchArgs(filters: SearchFilters) {
  return {
    p_area_slug: filters.area,
    p_category: filters.category,
    p_min_centavos: filters.minCentavos,
    p_max_centavos: filters.maxCentavos,
    p_move_in: filters.moveIn,
  };
}
