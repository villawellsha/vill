import { setContent } from "@/lib/repo/content";
import { insertBlackout } from "@/lib/repo/blackouts";
import { insertInquiry } from "@/lib/repo/inquiries";
import { createPackage } from "@/lib/repo/packages";
import { insertReview } from "@/lib/repo/reviews";
import { DEFAULT_SETTINGS, saveSettings } from "@/lib/repo/settings";
import { deriveWindow } from "@/lib/availability";
import { quote } from "@/lib/pricing";
import { insertBooking } from "@/lib/repo/bookings";
import { getPackageBySlug } from "@/lib/repo/packages";
import { insertPayment } from "@/lib/repo/payments";
import { addDays, addHours, nowManila, todayManila, weekday } from "@/lib/time";
import type { BookingSource, BookingStatus, PackageInput } from "@/lib/types";

// First-boot demo data. Everything the owner has not told us (rates, times,
// capacity, inclusions, reviews, stats, photos) is a PLACEHOLDER and is
// labelled as such in /admin. Only the contact details are real.

const SAMPLE = "[Sample] ";

export const SEED_PACKAGES: PackageInput[] = [
  {
    slug: "day-event",
    name: "Day Event",
    kind: "event",
    tagline: "The whole villa for a daytime celebration.",
    description:
      "Exclusive use of Villa Wellsha from morning to late afternoon. Suited to birthdays, baptism receptions and family lunches.",
    occasions: ["birthday", "baptism", "reunion", "wedding"],
    start_time: "08:00",
    end_time: "17:00",
    end_day_offset: 0,
    included_pax: 50,
    max_pax: 80,
    extra_pax_fee: 150,
    base_rate: 15000,
    weekend_rate: 18000,
    inclusions: [
      "Exclusive use of the venue for your time window",
      SAMPLE + "Tables and chairs for your guest count",
      SAMPLE + "Use of the function area and garden",
      SAMPLE + "On-site caretaker during your event",
    ],
    photos: ["/images/stock/long-table.jpg"],
    sort: 1,
    active: true,
  },
  {
    slug: "evening-event",
    name: "Evening Event",
    kind: "event",
    tagline: "An evening the venue is yours alone.",
    description:
      "Exclusive use of Villa Wellsha for an evening programme. Suited to dinner receptions, debuts and birthday parties.",
    occasions: ["birthday", "wedding", "reunion"],
    start_time: "18:00",
    end_time: "23:00",
    end_day_offset: 0,
    included_pax: 50,
    max_pax: 80,
    extra_pax_fee: 150,
    base_rate: 14000,
    weekend_rate: 17000,
    inclusions: [
      "Exclusive use of the venue for your time window",
      SAMPLE + "Tables and chairs for your guest count",
      SAMPLE + "Evening lighting in the function area",
      SAMPLE + "On-site caretaker during your event",
    ],
    photos: ["/images/stock/evening-toast.jpg"],
    sort: 2,
    active: true,
  },
  {
    slug: "whole-day-event",
    name: "Whole-Day Event",
    kind: "event",
    tagline: "Morning set-up to late-night send-off.",
    description:
      "The venue from morning until night. Time for set-up, ceremony, reception and an unhurried pack-down.",
    occasions: ["wedding", "birthday", "reunion", "baptism"],
    start_time: "08:00",
    end_time: "23:00",
    end_day_offset: 0,
    included_pax: 60,
    max_pax: 100,
    extra_pax_fee: 150,
    base_rate: 25000,
    weekend_rate: 30000,
    inclusions: [
      "Exclusive use of the venue for your time window",
      SAMPLE + "Tables and chairs for your guest count",
      SAMPLE + "Early access for suppliers and stylists",
      SAMPLE + "Use of the function area and garden",
      SAMPLE + "On-site caretaker during your event",
    ],
    photos: ["/images/stock/banquet.jpg"],
    sort: 3,
    active: true,
  },
  {
    slug: "overnight-stay",
    name: "Overnight Stay",
    kind: "stay",
    tagline: "The whole house, overnight, just your group.",
    description:
      "An Airbnb-style private stay. Check in mid-afternoon, check out at noon, and nobody else is booked in while you are here.",
    occasions: ["stay", "reunion"],
    start_time: "14:00",
    end_time: "12:00",
    end_day_offset: 1,
    included_pax: 15,
    max_pax: 25,
    extra_pax_fee: 300,
    base_rate: 10000,
    weekend_rate: 12000,
    inclusions: [
      "Exclusive use of the whole villa for your stay",
      SAMPLE + "Air-conditioned bedrooms",
      SAMPLE + "Kitchen and dining area",
      SAMPLE + "Wi-Fi",
    ],
    photos: ["/images/stock/stay.jpg"],
    sort: 4,
    active: true,
  },
  {
    slug: "corporate-half-day",
    name: "Corporate Half-Day",
    kind: "event",
    tagline: "A quiet morning off-site for your team.",
    description:
      "A private half-day for meetings, planning sessions and small trainings, away from office interruptions.",
    occasions: ["corporate"],
    start_time: "08:00",
    end_time: "12:00",
    end_day_offset: 0,
    included_pax: 20,
    max_pax: 40,
    extra_pax_fee: 200,
    base_rate: 8000,
    weekend_rate: 9000,
    inclusions: [
      "Exclusive use of the venue for your time window",
      SAMPLE + "Meeting tables and chairs",
      SAMPLE + "Wi-Fi",
      SAMPLE + "Projector screen or TV",
    ],
    photos: ["/images/stock/corporate.jpg"],
    sort: 5,
    active: true,
  },
];

/** First Monday strictly after `date`. */
export function nextMonday(date: string): string {
  let d = addDays(date, 1);
  while (weekday(d) !== 1) d = addDays(d, 1);
  return d;
}

/** Stock photos (Unsplash) that illustrate the occasions. They do not show the villa. */
const STOCK_GALLERY: [string, string][] = [
  ["long-table", "a long table set with flowers for a reception"],
  ["birthday", "balloons at a birthday party"],
  ["wedding", "a garden wedding aisle with flowers"],
  ["banquet", "round tables set for a banquet"],
  ["buffet", "a catering buffet"],
  ["evening-toast", "guests raising a toast under string lights"],
  ["corporate", "a meeting room set for a planning day"],
  ["reunion", "a family group with arms around each other"],
  ["stay", "a bedroom made up for an overnight stay"],
  ["cake", "a celebration cake"],
  ["place-setting", "a place setting with glassware and flowers"],
  ["workshop", "a small team workshop"],
];

async function seedContent(): Promise<void> {
  await setContent("hero_image", "/images/stock/hero.jpg");
  await setContent("about", {
    heading: "One venue. One booking at a time.",
    body:
      "Villa Wellsha is a private event place and Airbnb-style stay inside Villa Verde Subdivision, Novaliches. When you book, the whole place is yours: no other party is scheduled alongside you.\n\nPlaceholder: describe the spaces, the pool or garden, and what makes the villa special.",
    host: "Placeholder: introduce the host in two sentences. Who will guests deal with, and how fast do you reply?",
    included: [
      "The venue to yourselves for your whole booking",
      "A host you can reach by phone or Messenger",
      "Placeholder: list what every booking includes",
    ],
    is_placeholder: true,
  });
  await setContent("faqs", [
    {
      q: "How do I secure my date, and what if I cancel?",
      a: "Send a booking request online. We reply within 24 hours, and a deposit by GCash secures the date; the exact amount is shown before you submit. Your date is not held until the deposit is received. We will explain the cancellation terms for your booking before you pay.",
    },
    {
      q: "How many guests can the villa hold?",
      a: "Each package lists the guests included and the maximum it allows. Pick your guest count when you check a date and we only show the packages that fit.",
    },
    {
      q: "Is there parking?",
      a: "The villa is inside a residential subdivision, so parking depends on your guest count. Tell us how many cars to expect and we will confirm arrangements for your date.",
    },
    {
      q: "Can we bring our own caterer or food?",
      a: "Tell us your plan in the special requests box when you book, or message us first. We will confirm what is allowed for your event before you pay a deposit.",
    },
    {
      q: "Is there a curfew or noise limit?",
      a: "Yes, we are in a subdivision with neighbours, so events end at the time shown on your package and sound is kept at a considerate level. Ask us for the exact rules for your date.",
    },
  ]);
  await setContent("stats", [
    { value: "000", label: "events hosted (placeholder)", is_placeholder: true },
    { value: "0.0★", label: "average guest rating (placeholder)", is_placeholder: true },
    { value: "00", label: "repeat families (placeholder)", is_placeholder: true },
  ]);
  await setContent("badges", ["One booking at a time", "You deal directly with the host", "Pay the deposit by GCash"]);
  await setContent(
    "gallery",
    STOCK_GALLERY.map(([file, alt]) => ({ src: `/images/stock/${file}.jpg`, alt: `Illustrative photo: ${alt}`, is_placeholder: false })),
  );
  await setContent("location", {
    directions:
      "We are inside Villa Verde Subdivision in Novaliches, Quezon City. Search “Villa Wellsha” or the address in Google Maps or Waze. Placeholder: add the nearest landmark and which gate to use.",
    parking: "Placeholder: say how many cars fit inside and where the rest should park.",
    map_query: "Lot 8, 107 Morena St., Villa Verde Subd., Novaliches, Quezon City",
  });
}

async function seedReviews(): Promise<void> {
  const samples = [
    ["Placeholder Guest A", "birthday", "Placeholder review. Replace with a real guest's words about their birthday party."],
    ["Placeholder Guest B", "baptism", "Placeholder review. Replace with a real guest's words about their baptism reception."],
    ["Placeholder Guest C", "wedding", "Placeholder review. Replace with a real couple's words about their wedding."],
    ["Placeholder Guest D", "reunion", "Placeholder review. Replace with a real family's words about their reunion."],
    ["Placeholder Guest E", "stay", "Placeholder review. Replace with a real guest's words about their overnight stay."],
  ];
  for (const [guest_name, occasion, text] of samples) {
    await insertReview({ guest_name, occasion, text, rating: 5, published: true, is_placeholder: true });
  }
}

async function seedInquiries(): Promise<void> {
  const now = nowManila();
  const today = todayManila();
  const rows = [
    { type: "message", name: "Demo: Liza Ramos", mobile: "+639171110001", message: "Hi! Is the villa free on the last Saturday of next month?", status: "new", hoursAgo: 3 },
    { type: "consultation", name: "Demo: Marco Dela Cruz", mobile: "+639171110002", occasion: "wedding", preferred_date: addDays(today, 5), message: "We would like to see the place before deciding. Afternoon works best.", status: "new", hoursAgo: 20 },
    { type: "quote", name: "Demo: Ana Villanueva", mobile: "+639171110003", email: "ana.demo@example.com", occasion: "birthday", preferred_date: addDays(today, 30), pax: 70, budget: "₱20,000 – ₱30,000", message: "7th birthday, afternoon, around 70 guests with our own caterer.", status: "contacted", notes: "Called back. Sending options.", hoursAgo: 50 },
    { type: "quote", name: "Demo: Northgate Trading", mobile: "+639171110004", email: "hr.demo@example.com", occasion: "corporate", preferred_date: addDays(today, 21), pax: 30, budget: "Below ₱10,000", message: "Half-day planning session for 30 people. Need a projector.", status: "won", notes: "Booked by phone.", hoursAgo: 120 },
    { type: "message", name: "Demo: Jun Bautista", mobile: "+639171110005", message: "Do you allow pets for overnight stays?", status: "contacted", notes: "Replied on Messenger.", hoursAgo: 75 },
    { type: "consultation", name: "Demo: Grace Tan", mobile: "+639171110006", occasion: "reunion", preferred_date: addDays(today, 9), message: "Call me after 6pm please.", status: "lost", notes: "Chose a date we could not offer.", hoursAgo: 200 },
  ] as const;
  for (const r of rows) {
    await insertInquiry({
      type: r.type,
      name: r.name,
      mobile: r.mobile,
      email: "email" in r ? r.email : null,
      occasion: "occasion" in r ? r.occasion : null,
      preferred_date: "preferred_date" in r ? r.preferred_date : null,
      pax: "pax" in r ? r.pax : null,
      budget: "budget" in r ? r.budget : null,
      message: r.message,
      status: r.status,
      notes: "notes" in r ? r.notes : "",
      created_at: addHours(now, -r.hoursAgo),
    });
  }
}

async function seedBlackouts(): Promise<void> {
  const w0 = nextMonday(todayManila());
  const w3 = addDays(w0, 21);
  const w4 = addDays(w0, 28);
  await insertBlackout({ start_at: `${w3}T14:00`, end_at: `${addDays(w3, 2)}T12:00`, reason: "Booked on Airbnb", source: "airbnb" });
  await insertBlackout({ start_at: `${addDays(w4, 1)}T08:00`, end_at: `${addDays(w4, 1)}T17:00`, reason: "Maintenance", source: "maintenance" });
}

interface SeedBooking {
  pkg: string;
  /** Event date or check-in date. */
  date: string;
  nights?: number;
  status: BookingStatus;
  source: BookingSource;
  name: string;
  occasion: string;
  pax: number;
  /** "deposit", "full" or nothing paid. */
  paid?: "deposit" | "full";
  reason?: string;
  createdHoursAgo: number;
  requests?: string;
}

/**
 * 18 demo bookings relative to today. Blocking bookings never conflict with
 * each other or with the two blackouts. Week numbers count from next Monday.
 */
async function seedBookings(): Promise<void> {
  const today = todayManila();
  const now = nowManila();
  const w = (week: number, dayFromMonday: number) => addDays(nextMonday(today), week * 7 + dayFromMonday);
  const rows: SeedBooking[] = [
    { pkg: "day-event", date: addDays(today, -3), status: "completed", source: "facebook", name: "Demo: Santos family", occasion: "baptism", pax: 45, paid: "full", createdHoursAgo: 400 },
    { pkg: "whole-day-event", date: today, status: "ongoing", source: "phone", name: "Demo: Reyes–Lim wedding", occasion: "wedding", pax: 80, paid: "deposit", createdHoursAgo: 500 },
    // Corporate half-day ends 12:00; the stay checks in 14:00 the same day:
    // exactly the 2-hour buffer.
    { pkg: "corporate-half-day", date: w(0, 1), status: "confirmed", source: "website", name: "Demo: Northgate Trading", occasion: "corporate", pax: 30, paid: "deposit", createdHoursAgo: 130 },
    { pkg: "overnight-stay", date: w(0, 1), nights: 2, status: "confirmed", source: "facebook", name: "Demo: Cruz barkada", occasion: "stay", pax: 12, paid: "deposit", createdHoursAgo: 96 },
    // The stay above checks out Thu 12:00; this event starts the same day.
    { pkg: "evening-event", date: w(0, 3), status: "confirmed", source: "phone", name: "Demo: Lola Nena's 70th", occasion: "birthday", pax: 55, createdHoursAgo: 60 },
    // Two PENDING requests competing for the same Saturday.
    { pkg: "whole-day-event", date: w(0, 5), status: "pending", source: "website", name: "Demo: Garcia debut", occasion: "birthday", pax: 90, createdHoursAgo: 72, requests: "We will bring our own lights and sounds." },
    { pkg: "day-event", date: w(0, 5), status: "pending", source: "facebook", name: "Demo: Baby Theo's baptism", occasion: "baptism", pax: 50, createdHoursAgo: 5 },
    { pkg: "day-event", date: w(0, 6), status: "declined", source: "website", name: "Demo: Mendoza reunion", occasion: "reunion", pax: 80, reason: "Guest asked for a 2am finish, past our curfew.", createdHoursAgo: 150 },
    { pkg: "evening-event", date: w(1, 2), status: "cancelled", source: "phone", name: "Demo: Ong anniversary", occasion: "wedding", pax: 40, reason: "Guest moved the party to their home.", createdHoursAgo: 200 },
    { pkg: "whole-day-event", date: w(1, 5), status: "confirmed", source: "walk_in", name: "Demo: Aquino–Flores wedding", occasion: "wedding", pax: 100, paid: "deposit", createdHoursAgo: 300 },
    { pkg: "overnight-stay", date: w(1, 6), nights: 2, status: "pending", source: "website", name: "Demo: Tan family", occasion: "reunion", pax: 18, createdHoursAgo: 30 },
    { pkg: "corporate-half-day", date: w(2, 2), status: "confirmed", source: "phone", name: "Demo: Brightline Inc.", occasion: "corporate", pax: 25, createdHoursAgo: 80 },
    { pkg: "overnight-stay", date: w(2, 4), nights: 2, status: "confirmed", source: "airbnb", name: "Demo: Airbnb guest (Paolo)", occasion: "stay", pax: 10, paid: "full", createdHoursAgo: 220 },
    { pkg: "evening-event", date: w(2, 6), status: "pending", source: "website", name: "Demo: Javier despedida", occasion: "reunion", pax: 35, createdHoursAgo: 12 },
    { pkg: "day-event", date: w(3, 5), status: "confirmed", source: "facebook", name: "Demo: Mia's 7th birthday", occasion: "birthday", pax: 60, paid: "deposit", createdHoursAgo: 110 },
    { pkg: "evening-event", date: w(3, 6), status: "confirmed", source: "website", name: "Demo: Ramos silver anniversary", occasion: "wedding", pax: 50, paid: "deposit", createdHoursAgo: 90 },
    { pkg: "overnight-stay", date: w(4, 3), nights: 1, status: "cancelled", source: "website", name: "Demo: Uy family", occasion: "stay", pax: 8, reason: "No deposit received after two follow-ups.", createdHoursAgo: 260 },
    { pkg: "whole-day-event", date: w(4, 5), status: "pending", source: "other", name: "Demo: Class of 2007 reunion", occasion: "reunion", pax: 70, createdHoursAgo: 2 },
  ];
  const opts = { weekendDays: DEFAULT_SETTINGS.weekend_days, depositPercent: DEFAULT_SETTINGS.deposit_percent };
  const prefix = `VW-${now.slice(2, 4)}${now.slice(5, 7)}-`;
  for (const [i, r] of rows.entries()) {
    const pkg = (await getPackageBySlug(r.pkg))!;
    const window = deriveWindow(
      pkg,
      pkg.kind === "stay" ? { checkIn: r.date, checkOut: addDays(r.date, r.nights ?? 1) } : { date: r.date },
    );
    const q = quote(pkg, r.date, window.units, r.pax, opts);
    const created = addHours(now, -r.createdHoursAgo);
    const decided = r.status === "pending" ? null : addHours(created, 6);
    const id = await insertBooking({
      code: `${prefix}${String(i + 1).padStart(4, "0")}`,
      package_id: pkg.id,
      kind: pkg.kind,
      occasion: r.occasion,
      guest_name: r.name,
      mobile: `+63917555${String(1000 + i)}`,
      email: null,
      pax: r.pax,
      requests: r.requests ?? "",
      start_at: window.start_at,
      end_at: window.end_at,
      units: window.units,
      subtotal: q.subtotal,
      extra_pax_total: q.extra_pax_total,
      total: q.total,
      price_override_note: null,
      deposit_due: q.deposit_due,
      status: r.status,
      status_reason: r.reason ?? null,
      source: r.source,
      created_at: created,
      decided_at: decided,
    });
    if (r.paid) {
      await insertPayment({ booking_id: id, kind: "deposit", amount: q.deposit_due, method: "gcash", ref: `DEMO-${1000 + i}`, received_at: addHours(created, 8) });
    }
    if (r.paid === "full") {
      await insertPayment({ booking_id: id, kind: "balance", amount: q.total - q.deposit_due, method: "cash", ref: null, received_at: addHours(created, 30) });
    }
  }
}

/** "base" = what a real site needs to open (settings, packages, content); "demo" adds sample activity. */
export async function seedDatabase(mode: "demo" | "base" = "demo"): Promise<void> {
  await saveSettings(DEFAULT_SETTINGS);
  for (const p of SEED_PACKAGES) await createPackage(p);
  await seedContent();
  if (mode === "base") return;
  await seedReviews();
  await seedInquiries();
  await seedBlackouts();
  await seedBookings();
}
