import { createBlock } from "./blocks";
import { cancelBooking, completeBooking, createBooking } from "./bookings";
import { addDays, manilaToday } from "./dates";
import { insertId, resetSchema, writeTx, type Db } from "./db-core";
import { bookingMoney, loadPayments, recordPayment, rejectPayment, submitGuestPayment, verifyPayment } from "./payments";
import type { Booking, Package, Slot } from "./types";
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
        p.baseGuests ?? null, p.extraGuestFee ?? null, p.min, p.max, p.damageDeposit, `/photos/villa/package-${p.code}.jpg`, index + 1],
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
  const { halls } = await writeTx(db, (t) => seedBase(t));
  await seedBookings(db, halls, now);
  const count = async (table: string) => (await db.get<{ n: number }>(`select count(*)::int as n from ${table}`))!.n;
  return { packages: await count("packages"), bookings: await count("bookings"), blocks: await count("blocks") };
}

// ── Sample bookings: fictional guests, made through the real booking rules ──

type Sample = {
  day: number; // event date, in days from today
  made: number; // days before the event that it was booked
  code: string;
  slot?: string;
  guests: number;
  source: "online" | "staff";
  cash?: boolean;
  occasion?: string;
  /** What happened after it was booked. */
  story: "waiting" | "deposit" | "paid" | "paid_damage" | "done" | "done_kept" | "rejected" | "cancelled_refund" | "balance_waiting";
};

// Every status, every package, both sources, payments in every state.
const SAMPLES: Sample[] = [
  { day: -30, made: 15, code: "fra", slot: "Day", guests: 45, source: "staff", cash: true, occasion: "Birthday", story: "done" },
  { day: -26, made: 20, code: "frb", slot: "Night", guests: 25, source: "online", occasion: "Anniversary", story: "done_kept" },
  { day: -21, made: 12, code: "corp", guests: 25, source: "online", occasion: "Company event", story: "done" },
  { day: -17, made: 9, code: "stay2", guests: 16, source: "staff", occasion: "Reunion", story: "done" },
  { day: -12, made: 6, code: "room", guests: 2, source: "online", story: "done" },
  { day: -9, made: 14, code: "stay1", guests: 12, source: "online", occasion: "Staycation", story: "cancelled_refund" },
  { day: -6, made: 10, code: "fra", slot: "Night", guests: 40, source: "online", occasion: "Birthday", story: "rejected" },
  { day: -3, made: 4, code: "room", guests: 3, source: "staff", cash: true, story: "done" },
  { day: 0, made: 10, code: "frb", slot: "Day", guests: 28, source: "staff", occasion: "Christening", story: "paid_damage" },
  { day: 1, made: 14, code: "corp", guests: 20, source: "online", occasion: "Company event", story: "deposit" }, // balance overdue
  { day: 1, made: 6, code: "room", guests: 2, source: "online", story: "paid_damage" },
  { day: 4, made: 5, code: "fra", slot: "Day", guests: 50, source: "online", occasion: "Wedding", story: "waiting" },
  { day: 6, made: 6, code: "frb", slot: "Night", guests: 20, source: "online", occasion: "Birthday", story: "waiting" },
  { day: 9, made: 12, code: "stay2", guests: 18, source: "online", occasion: "Reunion", story: "balance_waiting" },
  { day: 14, made: 20, code: "fra", slot: "Night", guests: 42, source: "online", occasion: "Anniversary", story: "deposit" },
  { day: 14, made: 18, code: "frb", slot: "Day", guests: 30, source: "staff", occasion: "Christening", story: "paid" },
  { day: 21, made: 25, code: "stay1", guests: 15, source: "staff", occasion: "Staycation", story: "deposit" },
  { day: 45, made: 50, code: "corp", guests: 40, source: "online", occasion: "Company event", story: "deposit" },
];

// Obviously made-up people.
const FIRST = ["Juana", "Pedro", "Maria", "Jose", "Ana", "Andres", "Liza", "Ramon", "Carmen"];
const LAST = ["Sample", "Halimbawa", "Demo", "Pagsubok", "Example", "Placeholder"];

export async function seedBookings(db: Db, halls: Record<string, number>, now: Date = new Date()): Promise<void> {
  const today = manilaToday(now);
  let refs = 0;
  const ref = () => `SAMPLE${String(++refs).padStart(6, "0")}`;
  const at = (daysFromNow: number) => new Date(now.getTime() + daysFromNow * 86400000);

  for (const [index, s] of SAMPLES.entries()) {
    const pkg = (await db.get<Package>("select * from packages where code = $1", [s.code]))!;
    const slots = await db.all<Slot>("select * from package_slots where package_id = $1 order by id", [pkg.id]);
    const slot = s.slot ? slots.find((x) => x.label === s.slot)! : slots[0];
    const madeAt = at(s.day - s.made);
    const result = await createBooking(
      db,
      {
        packageId: pkg.id,
        slotId: slot.id,
        date: addDays(today, s.day),
        guests: s.guests,
        name: `${FIRST[index % FIRST.length]} ${LAST[index % LAST.length]}`,
        mobile: `0917000${String(index + 1).padStart(4, "0")}`,
        email: index % 3 === 0 ? `guest${index + 1}@example.com` : "",
        occasion: s.occasion ?? "",
        notes: index % 5 === 0 ? "Sample booking from the seed." : "",
        idempotencyKey: `seed-${index + 1}-${madeAt.getTime()}`,
        source: s.source,
        paymentMethod: s.cash ? "cash" : "gcash",
        reference: s.cash ? "" : ref(),
        agree: true,
      },
      madeAt,
    );
    const id = result.id;
    const first = (await loadPayments(db, id))[0];
    const booking = (await db.get<Booking>("select * from bookings where id = $1", [id]))!;
    const soon = at(s.day - s.made + 1);
    const settle = async () => {
      const money = bookingMoney(booking, await loadPayments(db, id));
      if (money.balance > 0) {
        await recordPayment(db, id, { kind: "balance", amount: money.balance, method: s.cash ? "cash" : "gcash", reference: s.cash ? "" : ref(), note: "" }, at(s.day - 2));
      }
    };
    const damage = () =>
      recordPayment(db, id, { kind: "damage_deposit", amount: booking.damage_deposit, method: s.cash ? "cash" : "gcash", reference: s.cash ? "" : ref(), note: "" }, at(s.day - 2));

    if (s.story === "waiting") continue;
    if (s.story === "rejected") {
      await rejectPayment(db, first.id, soon);
      continue;
    }
    if (first.status === "submitted") await verifyPayment(db, first.id, soon);

    if (s.story === "cancelled_refund") {
      await cancelBooking(db, id, "Guest asked to cancel.", at(s.day - 4));
      await recordPayment(db, id, { kind: "refund", amount: first.amount, method: "gcash", reference: ref(), note: "Deposit refunded, as agreed with the guest." }, at(s.day - 3));
    } else if (s.story === "balance_waiting") {
      await submitGuestPayment(db, id, "balance", ref(), at(-1));
    } else if (s.story === "paid") {
      await settle();
    } else if (s.story === "paid_damage") {
      await settle();
      await damage();
    } else if (s.story === "done" || s.story === "done_kept") {
      await settle();
      await damage();
      await completeBooking(db, id, at(s.day + 1));
      const kept = s.story === "done_kept" ? 500 : 0;
      await recordPayment(
        db, id,
        { kind: "damage_refund", amount: booking.damage_deposit - kept, method: s.cash ? "cash" : "gcash", reference: s.cash ? "" : ref(), note: kept ? "Kept ₱500 for a broken glass." : "Returned in full." },
        at(s.day + 1),
      );
    }
  }

  // Two blocks: one hall maintenance day and one whole-villa day.
  const day = (n: number) => addDays(today, n);
  await createBlock(db, { hallId: halls.lounge, startAt: `${day(11)} 00:00`, endAt: `${day(11)} 23:59`, reason: "Maintenance: Lounge / Living Hall" }, now);
  await createBlock(db, { hallId: null, startAt: `${day(25)} 00:00`, endAt: `${day(25)} 23:59`, reason: "Private use" }, now);
}
