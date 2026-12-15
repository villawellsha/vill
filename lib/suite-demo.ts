// Demo data that agrees with the other five apps (SPEC-07 section 7,
// SUITE-NOTES section 9). Everything here is fictional and mirrors what the
// neighbours' own seeds contain, so the six demo databases tell one story:
//   hr    the staff whose names appear on movements here
//   book  the booking codes and dates that seeded uses refer to
//   shop  three variants whose SKUs and stock equal three items here
// If a neighbour's demo changes, this file is the one place to follow it.
import { addDays } from "./dates";

/** hr's seeded employees as its staff list shows them: first name and the initial of the surname. */
export const DEMO_OWNER = "Carmela M.";
export const DEMO_STAFF = ["Ana D.", "Ramon V.", "Niño P.", "Jose R."];

/** Three shop variants (shop/lib/seed-data.ts) with their seeded stock. Costs are made up. */
export const DEMO_SHOP_ITEMS = [
  { sku: "BL-SOP-LAV", name: "Coconut Milk Soap, Lavender", quantity: 40, cost: 96.5, min: 8 },
  { sku: "BL-SOP-UNS", name: "Coconut Milk Soap, Unscented", quantity: 25, cost: 92.75, min: 8 },
  { sku: "BL-HNY-250", name: "Wild Honey, 250 g jar", quantity: 38, cost: 265.4, min: 6 },
];

export type DemoBooking = { code: string; date: string; start: string; end: string; ends_next_day: boolean; package: string; guests: number; status: "confirmed" | "cancelled" | "completed" };

const PACKAGES: Record<string, { name: string; slots: Record<string, [string, string, boolean]> }> = {
  fra: { name: "Function Room A", slots: { Day: ["08:00", "14:00", false], Night: ["16:00", "22:00", false] } },
  frb: { name: "Function Room B", slots: { Day: ["08:00", "14:00", false], Night: ["16:00", "22:00", false] } },
  corp: { name: "Corporate Day Meeting", slots: { Day: ["08:00", "16:00", false] } },
  stay2: { name: "Staycation – 2 Rooms (day use)", slots: { "Day use": ["08:00", "22:00", false] } },
  stay1: { name: "Staycation – 1 Room (day use)", slots: { "Day use": ["08:00", "22:00", false] } },
  room: { name: "Overnight Room", slots: { Overnight: ["14:00", "12:00", true] } },
};

// The booking system's sample bookings, in its order (booking/lib/seed.ts):
// event day from today, days booked ahead, package, slot, guests, and how it ended up.
// "none" = never confirmed there (still waiting, or its payment was rejected), so no event reaches this app.
const SAMPLES: [number, number, string, string | null, number, "completed" | "confirmed" | "cancelled" | "none"][] = [
  [-30, 15, "fra", "Day", 45, "completed"],
  [-26, 20, "frb", "Night", 25, "completed"],
  [-21, 12, "corp", null, 25, "completed"],
  [-17, 9, "stay2", null, 16, "completed"],
  [-12, 6, "room", null, 2, "completed"],
  [-9, 14, "stay1", null, 12, "cancelled"],
  [-6, 10, "fra", "Night", 40, "none"],
  [-3, 4, "room", null, 3, "completed"],
  [0, 10, "frb", "Day", 28, "confirmed"],
  [1, 14, "corp", null, 20, "confirmed"],
  [1, 6, "room", null, 2, "confirmed"],
  [4, 5, "fra", "Day", 50, "none"],
  [6, 6, "frb", "Night", 20, "none"],
  [9, 12, "stay2", null, 18, "confirmed"],
  [14, 20, "fra", "Night", 42, "confirmed"],
  [14, 18, "frb", "Day", 30, "confirmed"],
  [21, 25, "stay1", null, 15, "confirmed"],
  [45, 50, "corp", null, 40, "confirmed"],
];

/**
 * The bookings the booking system's demo would have told this app about, with
 * the codes its own rule gives them: "VW-" + year and month of creation + a
 * sequence that restarts each month, in the order they were made.
 */
export function demoBookings(today: string): DemoBooking[] {
  const counters = new Map<string, number>();
  const out: DemoBooking[] = [];
  for (const [day, made, pkg, slot, guests, status] of SAMPLES) {
    const created = addDays(today, day - made);
    const period = created.slice(2, 4) + created.slice(5, 7);
    const no = (counters.get(period) ?? 0) + 1;
    counters.set(period, no);
    if (status === "none") continue;
    const p = PACKAGES[pkg];
    const [start, end, nextDay] = p.slots[slot ?? Object.keys(p.slots)[0]];
    out.push({ code: `VW-${period}-${String(no).padStart(4, "0")}`, date: addDays(today, day), start, end, ends_next_day: nextDay, package: p.name, guests, status });
  }
  return out;
}

/** Why `npm run suite:demo` will not run, or null when it may. */
export function demoRefusal(env: Record<string, string | undefined>): string | null {
  if (env.NODE_ENV === "production") return "Refusing to load demo data: NODE_ENV is production. Demo data never goes into a production run.";
  if (env.DATABASE_URL && env.ALLOW_REMOTE_RESET !== "1") {
    return "Refusing to load demo data into a hosted database: DATABASE_URL is set, and this empties the app's schema first.\nIf that is really what you want, run it again with ALLOW_REMOTE_RESET=1.";
  }
  return null;
}
