// The bundled Philippine address list (see content/ph and the README for its
// source). Server side only: cities are read from disk one province at a time.
import fs from "node:fs";
import path from "node:path";
import provinces from "@/content/ph/provinces.json";
import type { Province } from "./types";

const bySlug = new Map<string, Province>(provinces.map((p) => [p.slug, p]));
const cityCache = new Map<string, string[]>();

export const listProvinces = (): Province[] => provinces;
export const findProvince = (slug: string): Province | undefined => bySlug.get(slug);

/** Cities and municipalities of a province, or null for an unknown province. */
export function citiesOf(slug: string): string[] | null {
  // Only slugs from the bundled list are ever turned into a file name.
  if (!bySlug.has(slug)) return null;
  let cities = cityCache.get(slug);
  if (!cities) {
    cities = JSON.parse(fs.readFileSync(path.join(process.cwd(), "content", "ph", "cities", `${slug}.json`), "utf8")) as string[];
    cityCache.set(slug, cities);
  }
  return cities;
}

export const isValidPlace = (provinceSlug: string, city: string): boolean => citiesOf(provinceSlug)?.includes(city) ?? false;
