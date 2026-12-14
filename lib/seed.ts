import { insertId, resetSchema, writeTx, type Db } from "./db-core";
import { DEFAULT_SETTINGS, setSetting } from "./settings";

// ── Spaces (spec assumption 1) ────────────────────────────────────────────
export const SEED_HALLS = [
  { key: "lounge", name: "Lounge / Living Hall", capacity: 50 },
  { key: "long", name: "Long Hall + Veranda Dining", capacity: 100 },
] as const;

type SeedPackage = {
  code: string;
  name: string;
  group: "celebrate" | "stay";
  summary: string;
  inclusions: string[];
  hall: "lounge" | "long" | null; // CONFIRM with the owner (assumption 2)
  rooms: number; // CONFIRM with the owner (assumption 2)
  pricing: "flat" | "per_guest" | "base_plus_extra";
  price: number;
  baseGuests?: number;
  extraGuestFee?: number; // CONFIRM with the owner (assumption 5)
  min: number;
  max: number;
  damageDeposit: number;
  slots: { label: string; start: string; end: string; nextDay?: boolean }[];
};

const DAY_NIGHT = [
  { label: "Day", start: "08:00", end: "14:00" },
  { label: "Night", start: "16:00", end: "22:00" },
];

// ── Packages: names, guests, time slots, prices and damage deposits are the
// owner's (spec 2.1). Hall and room use are assumptions to confirm. Summaries
// and inclusions only restate those facts.
export const SEED_PACKAGES: SeedPackage[] = [
  {
    code: "fra",
    name: "Function Room A",
    group: "celebrate",
    summary: "The Lounge / Living Hall for 40 to 50 guests, for a day or a night slot.",
    inclusions: [
      "Exclusive use of the Lounge / Living Hall for your time slot",
      "2 guest rooms reserved for your group",
      "For 40 to 50 guests",
      "Shared use of the pool, kitchen and courtyard",
    ],
    hall: "lounge",
    rooms: 2,
    pricing: "flat",
    price: 10000,
    min: 40,
    max: 50,
    damageDeposit: 5000,
    slots: DAY_NIGHT,
  },
  {
    code: "frb",
    name: "Function Room B",
    group: "celebrate",
    summary: "The Long Hall and Veranda Dining for 20 to 30 guests, for a day or a night slot.",
    inclusions: [
      "Exclusive use of the Long Hall + Veranda Dining for your time slot",
      "1 guest room reserved for your group",
      "For 20 to 30 guests",
      "Shared use of the pool, kitchen and courtyard",
    ],
    hall: "long",
    rooms: 1,
    pricing: "flat",
    price: 6000,
    min: 20,
    max: 30,
    damageDeposit: 5000,
    slots: DAY_NIGHT,
  },
  {
    code: "corp",
    name: "Corporate Day Meeting",
    group: "celebrate",
    summary: "A full working day in the Lounge / Living Hall for 20 to 50 guests, priced per guest.",
    inclusions: [
      "Exclusive use of the Lounge / Living Hall from 8:00 AM to 4:00 PM",
      "For 20 to 50 guests",
      "Shared use of the pool, kitchen and courtyard",
    ],
    hall: "lounge",
    rooms: 0,
    pricing: "per_guest",
    price: 720,
    min: 20,
    max: 50,
    damageDeposit: 5000,
    slots: [{ label: "Day", start: "08:00", end: "16:00" }],
  },
  {
    code: "stay2",
    name: "Staycation – 2 Rooms (day use)",
    group: "stay",
    summary: "Day use for a group of 15 to 20, with two guest rooms and the Lounge / Living Hall.",
    inclusions: [
      "Day use from 8:00 AM to 10:00 PM",
      "2 guest rooms reserved for your group",
      "Use of the Lounge / Living Hall",
      "For 15 to 20 guests",
      "Shared use of the pool, kitchen and courtyard",
    ],
    hall: "lounge",
    rooms: 2,
    pricing: "per_guest",
    price: 400,
    min: 15,
    max: 20,
    damageDeposit: 2000,
    slots: [{ label: "Day use", start: "08:00", end: "22:00" }],
  },
  {
    code: "stay1",
    name: "Staycation – 1 Room (day use)",
    group: "stay",
    summary: "Day use for a group of 10 to 20, with one guest room and the Lounge / Living Hall.",
    inclusions: [
      "Day use from 8:00 AM to 10:00 PM",
      "1 guest room reserved for your group",
      "Use of the Lounge / Living Hall",
      "For 10 to 20 guests",
      "Shared use of the pool, kitchen and courtyard",
    ],
    hall: "lounge",
    rooms: 1,
    pricing: "per_guest",
    price: 400,
    min: 10,
    max: 20,
    damageDeposit: 2000,
    slots: [{ label: "Day use", start: "08:00", end: "22:00" }],
  },
  {
    code: "room",
    name: "Overnight Room",
    group: "stay",
    summary: "One guest room for the night, from 2:00 PM until 12:00 noon the next day.",
    inclusions: [
      "1 guest room for one night",
      "Check in 2:00 PM, check out 12:00 NN the next day",
      "For 2 guests; up to 4 with an extra-guest fee",
      "Shared use of the pool, kitchen and courtyard",
    ],
    hall: null,
    rooms: 1,
    pricing: "base_plus_extra",
    price: 1500,
    baseGuests: 2,
    extraGuestFee: 500,
    min: 2,
    max: 4,
    damageDeposit: 1000,
    slots: [{ label: "Overnight", start: "14:00", end: "12:00", nextDay: true }],
  },
];

/** Halls, packages, slots and settings. Used by the seed and by the tests. */
export async function seedBase(db: Db): Promise<{ halls: Record<string, number> }> {
  const halls: Record<string, number> = {};
  for (const hall of SEED_HALLS) {
    halls[hall.key] = await insertId(db, "insert into halls (name, capacity, active) values ($1, $2, 1)", [hall.name, hall.capacity]);
  }
  for (const [index, p] of SEED_PACKAGES.entries()) {
    const id = await insertId(
      db,
      `insert into packages (code, name, group_name, summary, inclusions, hall_id, rooms_needed, pricing, price,
         base_guests, extra_guest_fee, min_guests, max_guests, damage_deposit, image, active, sort_order)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, 1, $16)`,
      [p.code, p.name, p.group, p.summary, JSON.stringify(p.inclusions), p.hall ? halls[p.hall] : null, p.rooms, p.pricing, p.price,
        p.baseGuests ?? null, p.extraGuestFee ?? null, p.min, p.max, p.damageDeposit, `/photos/package-${p.code}.jpg`, index + 1],
    );
    for (const slot of p.slots) {
      await db.run(
        "insert into package_slots (package_id, label, start_time, end_time, ends_next_day, active) values ($1, $2, $3, $4, $5, 1)",
        [id, slot.label, slot.start, slot.end, slot.nextDay ? 1 : 0],
      );
    }
  }
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) await setSetting(db, key, value);
  return { halls };
}

/** Wipes this app's schema and loads the villa's data with sample bookings. */
export async function seed(db: Db, now: Date = new Date()): Promise<{ packages: number; bookings: number; blocks: number }> {
  await resetSchema(db);
  await writeTx(db, async (t) => {
    await seedBase(t);
  });
  void now;
  const count = async (table: string) => (await db.get<{ n: number }>(`select count(*)::int as n from ${table}`))!.n;
  return { packages: await count("packages"), bookings: await count("bookings"), blocks: await count("blocks") };
}
