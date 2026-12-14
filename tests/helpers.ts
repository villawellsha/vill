import { resetSchema, type Db } from "@/lib/db-core";
import { pgliteDb } from "@/lib/pg";
import { seedBase } from "@/lib/seed";

// One in-memory Postgres (PGlite) per test file; each test starts from a clean schema.
let shared: Promise<Db> | undefined;

export async function emptyDb(): Promise<Db> {
  shared ??= pgliteDb();
  const db = await shared;
  await resetSchema(db);
  return db;
}

/** A clean database with the halls, the six packages, their slots and the settings. */
export async function villaDb(): Promise<Db> {
  const db = await emptyDb();
  await seedBase(db);
  return db;
}

// ── Fixtures for the rule tests ───────────────────────────────────────────
import { createBooking, type BookingRequest } from "@/lib/bookings";
import type { Package, Slot } from "@/lib/types";

/** 10:00 AM on Tue, 1 Dec 2026 in Manila. */
export const NOW = new Date("2026-12-01T02:00:00Z");
export const TODAY = "2026-12-01";

export async function pkg(db: Db, code: string): Promise<Package> {
  return (await db.get<Package>("select * from packages where code = $1", [code]))!;
}

export async function slot(db: Db, code: string, label?: string): Promise<Slot> {
  const rows = await db.all<Slot>(
    "select s.* from package_slots s join packages p on p.id = s.package_id where p.code = $1 order by s.id", [code]);
  return label ? rows.find((s) => s.label === label)! : rows[0];
}

let counter = 0;
/** A valid request for a package's lowest guest count. `over` changes any field. */
export async function request(db: Db, code: string, label: string | undefined, date: string, over: Partial<BookingRequest> = {}): Promise<BookingRequest> {
  counter += 1;
  const p = await pkg(db, code);
  const s = await slot(db, code, label);
  return {
    packageId: p.id,
    slotId: s.id,
    date,
    guests: p.min_guests,
    name: `Test Guest ${counter}`,
    mobile: "09170000000",
    email: "",
    occasion: "",
    notes: "",
    idempotencyKey: `test-key-${counter}-${Math.random().toString(36).slice(2)}`,
    source: "online",
    paymentMethod: "gcash",
    reference: `REF${String(counter).padStart(9, "0")}`,
    agree: true,
    ...over,
  };
}

/** Books and returns the result; throws what createBooking throws. */
export async function book(db: Db, code: string, label: string | undefined, date: string, over: Partial<BookingRequest> = {}, now: Date = NOW) {
  return createBooking(db, await request(db, code, label, date, over), now);
}

export async function counts(db: Db) {
  const n = async (table: string) => (await db.get<{ n: number }>(`select count(*)::int as n from ${table}`))!.n;
  return { bookings: await n("bookings"), payments: await n("payments") };
}
