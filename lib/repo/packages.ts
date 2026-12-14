import { one, query } from "@/lib/db";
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

export async function listPackages(opts: { activeOnly?: boolean } = {}): Promise<Package[]> {
  const where = opts.activeOnly ? "WHERE active = 1" : "";
  const rows = await query(`SELECT * FROM packages ${where} ORDER BY sort, id`);
  return rows.map(toPackage);
}

export async function getPackage(id: number): Promise<Package | null> {
  const r = await one("SELECT * FROM packages WHERE id = ?", [id]);
  return r ? toPackage(r) : null;
}

export async function getPackageBySlug(slug: string): Promise<Package | null> {
  const r = await one("SELECT * FROM packages WHERE slug = ?", [slug]);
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

export async function createPackage(p: PackageInput): Promise<number> {
  const r = await one(
    `INSERT INTO packages (${COLUMNS.join(", ")}) VALUES (${COLUMNS.map(() => "?").join(", ")}) RETURNING id`,
    values(p),
  );
  return Number(r!.id);
}

export async function updatePackage(id: number, p: PackageInput): Promise<void> {
  await query(`UPDATE packages SET ${COLUMNS.map((c) => `${c} = ?`).join(", ")} WHERE id = ?`, [...values(p), id]);
}

export async function countBookingsForPackage(id: number): Promise<number> {
  const r = await one<{ n: number }>("SELECT COUNT(*)::int AS n FROM bookings WHERE package_id = ?", [id]);
  return Number(r?.n ?? 0);
}

/** Only packages that no booking refers to can be removed; others are deactivated. */
export async function deletePackage(id: number): Promise<void> {
  await query("DELETE FROM packages WHERE id = ?", [id]);
}
