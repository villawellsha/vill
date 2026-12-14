import { getDb } from "@/lib/db";
import type { Package, PackageInput, PackageKind } from "@/lib/types";

type Row = Record<string, unknown>;

function parseList(value: unknown): string[] {
  try {
    const v = JSON.parse(String(value));
    return Array.isArray(v) ? v.map(String) : [];
  } catch {
    return [];
  }
}

function toPackage(r: Row): Package {
  return {
    id: Number(r.id),
    slug: String(r.slug),
    name: String(r.name),
    kind: r.kind as PackageKind,
    tagline: String(r.tagline),
    description: String(r.description),
    occasions: parseList(r.occasions),
    start_time: String(r.start_time),
    end_time: String(r.end_time),
    end_day_offset: Number(r.end_day_offset),
    included_pax: Number(r.included_pax),
    max_pax: Number(r.max_pax),
    extra_pax_fee: Number(r.extra_pax_fee),
    base_rate: Number(r.base_rate),
    weekend_rate: Number(r.weekend_rate),
    inclusions: parseList(r.inclusions),
    photos: parseList(r.photos),
    sort: Number(r.sort),
    active: Boolean(r.active),
  };
}

export function listPackages(opts: { activeOnly?: boolean } = {}): Package[] {
  const where = opts.activeOnly ? "WHERE active = 1" : "";
  const rows = getDb().prepare(`SELECT * FROM packages ${where} ORDER BY sort, id`).all() as Row[];
  return rows.map(toPackage);
}

export function getPackage(id: number): Package | null {
  const r = getDb().prepare("SELECT * FROM packages WHERE id = ?").get(id) as Row | undefined;
  return r ? toPackage(r) : null;
}

export function getPackageBySlug(slug: string): Package | null {
  const r = getDb().prepare("SELECT * FROM packages WHERE slug = ?").get(slug) as Row | undefined;
  return r ? toPackage(r) : null;
}

const COLUMNS = [
  "slug", "name", "kind", "tagline", "description", "occasions", "start_time", "end_time",
  "end_day_offset", "included_pax", "max_pax", "extra_pax_fee", "base_rate", "weekend_rate",
  "inclusions", "photos", "sort", "active",
] as const;

function values(p: PackageInput) {
  return [
    p.slug, p.name, p.kind, p.tagline, p.description, JSON.stringify(p.occasions), p.start_time,
    p.end_time, p.end_day_offset, p.included_pax, p.max_pax, p.extra_pax_fee, p.base_rate,
    p.weekend_rate, JSON.stringify(p.inclusions), JSON.stringify(p.photos), p.sort, p.active ? 1 : 0,
  ];
}

export function createPackage(p: PackageInput): number {
  const res = getDb()
    .prepare(`INSERT INTO packages (${COLUMNS.join(", ")}) VALUES (${COLUMNS.map(() => "?").join(", ")})`)
    .run(...values(p));
  return Number(res.lastInsertRowid);
}

export function updatePackage(id: number, p: PackageInput): void {
  getDb()
    .prepare(`UPDATE packages SET ${COLUMNS.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`)
    .run(...values(p), id);
}

export function countBookingsForPackage(id: number): number {
  const r = getDb().prepare("SELECT COUNT(*) AS n FROM bookings WHERE package_id = ?").get(id) as { n: number };
  return Number(r.n);
}

/** Only packages that no booking refers to can be removed; others are deactivated. */
export function deletePackage(id: number): void {
  getDb().prepare("DELETE FROM packages WHERE id = ?").run(id);
}
