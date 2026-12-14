// Reading packages, slots and halls for the pages.
import type { Db } from "./db-core";
import type { Hall, Package, Slot } from "./types";

export type PackageView = Package & { slots: Slot[]; hall: Hall | null; inclusionList: string[] };

function parseInclusions(json: string): string[] {
  try {
    const value: unknown = JSON.parse(json);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];
  } catch {
    return [];
  }
}

export async function listHalls(db: Db): Promise<Hall[]> {
  return db.all<Hall>("select * from halls order by id");
}

/** Packages in display order. Public pages pass activeOnly; inactive slots are left out for them too. */
export async function listPackages(db: Db, options: { activeOnly?: boolean } = {}): Promise<PackageView[]> {
  const packages = await db.all<Package>(`select * from packages ${options.activeOnly ? "where active = 1" : ""} order by sort_order, id`);
  const slots = await db.all<Slot>(`select * from package_slots ${options.activeOnly ? "where active = 1" : ""} order by start_time, id`);
  const halls = await listHalls(db);
  return packages.map((p) => ({
    ...p,
    slots: slots.filter((s) => s.package_id === p.id),
    hall: halls.find((h) => h.id === p.hall_id) ?? null,
    inclusionList: parseInclusions(p.inclusions),
  }));
}

export async function getPackageByCode(db: Db, code: string, options: { activeOnly?: boolean } = {}): Promise<PackageView | undefined> {
  return (await listPackages(db, options)).find((p) => p.code === code);
}

/** "Lounge / Living Hall and 2 guest rooms" */
export function spacesLabel(pkg: Pick<PackageView, "hall" | "rooms_needed">): string {
  const parts: string[] = [];
  if (pkg.hall) parts.push(pkg.hall.name);
  if (pkg.rooms_needed > 0) parts.push(`${pkg.rooms_needed} guest room${pkg.rooms_needed === 1 ? "" : "s"}`);
  return parts.length ? parts.join(" and ") : "No hall or room is reserved";
}
