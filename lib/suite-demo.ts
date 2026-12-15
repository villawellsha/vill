// `npm run suite:demo` (SPEC-07 section 7, SUITE-NOTES section 9): the same
// sample bookings as `npm run seed`, adjusted so the six demo databases tell
// one story. Everything is fictional and obviously so.
//
//   hr     its fictional staff are the names on the staff bookings here
//   stock  its seeded uses refer to these bookings by code and date. The
//          inventory demo works the codes out from the same sample list and
//          the same rule (lib/seed.ts SAMPLES; "VW-" + year and month of
//          creation + a sequence that restarts each month), for the same
//          Manila date. So run all the demos on the same day, and do not
//          reorder the samples without changing the inventory demo too.
import { createEnquiry, linkEnquiryToBooking, updateEnquiry } from "./enquiries";
import { addDays, manilaToday } from "./dates";
import { writeTx, type Db } from "./db-core";
import { seed } from "./seed";

/** Current employees in HR's seed, as its staff list shows them: first name and the initial of the surname. */
export const DEMO_STAFF = ["Liza B.", "Ana D.", "Ramon V."];

/** Why the demo will not run, or null when it may. Never mentions the connection string. */
export function demoRefusal(env: Record<string, string | undefined>): string | null {
  if (env.NODE_ENV === "production") return "Refusing to load demo data: NODE_ENV is production. Demo data never goes into a production run.";
  if (env.DATABASE_URL && env.ALLOW_REMOTE_RESET !== "1") {
    return "Refusing to load demo data into a hosted database: DATABASE_URL is set, and this empties the app's tables first.\nIf that is really what you want, run it again with ALLOW_REMOTE_RESET=1.";
  }
  return null;
}

type DemoEnquiry = {
  name: string;
  /** Days before today that it arrived. */
  daysAgo: number;
  occasion: string;
  /** Preferred date, in days from today; null when the visitor gave none. */
  inDays: number | null;
  guests: number | null;
  message: string;
  status: "new" | "replied" | "booked" | "closed";
  notes?: string;
};

// Obviously made-up people, in the style of the sample bookings.
const ENQUIRIES: DemoEnquiry[] = [
  { name: "Liza Sample", daysAgo: 11, occasion: "Reunion", inDays: 9, guests: 18, message: "Sample enquiry: is the two-room staycation free that Thursday?", status: "booked", notes: "Booked by phone." },
  { name: "Ramon Halimbawa", daysAgo: 9, occasion: "Birthday", inDays: 30, guests: 45, message: "Sample enquiry: how much is Function Room A for an evening?", status: "replied", notes: "Sent the rates by text. Will call back." },
  { name: "Carmen Demo", daysAgo: 8, occasion: "Company event", inDays: null, guests: 30, message: "Sample enquiry: do you take company meetings on weekdays?", status: "closed", notes: "Chose another date; no booking." },
  { name: "Juana Pagsubok", daysAgo: 4, occasion: "Wedding", inDays: 60, guests: 50, message: "Sample enquiry: can we visit the villa before we decide?", status: "replied", notes: "Visit set for Saturday morning." },
  { name: "Pedro Example", daysAgo: 1, occasion: "Christening", inDays: 20, guests: 25, message: "Sample enquiry: is the Long Hall free that morning?", status: "new" },
  { name: "Ana Placeholder", daysAgo: 0, occasion: "Staycation", inDays: 12, guests: 4, message: "Sample enquiry: overnight room for four, is there an extra charge?", status: "new" },
];

/**
 * Empties this app's tables and loads the demo. `now` fixes "today" (Manila),
 * which the sample dates and therefore the booking codes depend on.
 */
export async function seedDemo(db: Db, now: Date = new Date()): Promise<{ packages: number; bookings: number; blocks: number; enquiries: number }> {
  const result = await seed(db, now);
  const today = manilaToday(now);

  await writeTx(db, async (t) => {
    // HR's fictional staff took the staff bookings.
    const staffBookings = await t.all<{ id: number }>("select id from bookings where source = 'staff' order by id");
    for (const [index, booking] of staffBookings.entries()) {
      await t.run("update bookings set staff_name = $1 where id = $2", [DEMO_STAFF[index % DEMO_STAFF.length], booking.id]);
    }
    // The inventory demo already knows these bookings, so nothing is waiting to be sent.
    await t.run("delete from suite_outbox");
  });

  for (const [index, e] of ENQUIRIES.entries()) {
    const at = new Date(now.getTime() - e.daysAgo * 86400000 - (e.daysAgo === 0 ? 3600000 : 0));
    const made = await createEnquiry(
      db,
      { name: e.name, mobile: `0917 000 ${String(9001 + index)}`, occasion: e.occasion, preferred_date: e.inDays === null ? null : addDays(today, e.inDays), guests: e.guests, message: e.message },
      at,
    );
    const handledAt = new Date(Math.min(now.getTime(), at.getTime() + 5 * 3600000));
    if (e.status === "booked") {
      // The sample booking on that date (the two-room staycation, nine days ahead) came from this enquiry.
      const booking = await db.get<{ id: number }>("select id from bookings where event_date = $1 and status = 'confirmed' order by id limit 1", [addDays(today, e.inDays ?? 0)]);
      if (booking) await writeTx(db, (t) => linkEnquiryToBooking(t, made.id, booking.id, handledAt.toISOString()));
    }
    if (e.status !== "new") await updateEnquiry(db, made.id, { status: e.status, notes: e.notes ?? "", handledBy: DEMO_STAFF[index % DEMO_STAFF.length] }, handledAt);
  }
  return { ...result, enquiries: ENQUIRIES.length };
}
