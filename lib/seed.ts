import { setContent } from "@/lib/repo/content";
import { insertBlackout } from "@/lib/repo/blackouts";
import { insertInquiry } from "@/lib/repo/inquiries";
import { createPackage } from "@/lib/repo/packages";
import { insertReview } from "@/lib/repo/reviews";
import { DEFAULT_SETTINGS, saveSettings } from "@/lib/repo/settings";
import { addDays, addHours, nowManila, todayManila, weekday } from "@/lib/time";
import type { PackageInput } from "@/lib/types";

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
    photos: ["/images/package-day-event-placeholder.svg"],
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
    photos: ["/images/package-evening-event-placeholder.svg"],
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
    photos: ["/images/package-whole-day-event-placeholder.svg"],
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
    photos: ["/images/package-overnight-stay-placeholder.svg"],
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
    photos: ["/images/package-corporate-half-day-placeholder.svg"],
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

function seedContent(): void {
  setContent("hero_image", "/images/hero-placeholder.svg");
  setContent("about", {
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
  setContent("faqs", [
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
  setContent("stats", [
    { value: "000", label: "events hosted (placeholder)", is_placeholder: true },
    { value: "0.0★", label: "average guest rating (placeholder)", is_placeholder: true },
    { value: "00", label: "repeat families (placeholder)", is_placeholder: true },
  ]);
  setContent("badges", ["One booking at a time", "You deal directly with the host", "Pay the deposit by GCash"]);
  setContent(
    "gallery",
    Array.from({ length: 12 }, (_, i) => ({
      src: `/images/gallery-${String(i + 1).padStart(2, "0")}-placeholder.svg`,
      alt: `Placeholder for gallery photo ${i + 1} of Villa Wellsha`,
      is_placeholder: true,
    })),
  );
  setContent("location", {
    directions:
      "We are inside Villa Verde Subdivision in Novaliches, Quezon City. Search “Villa Wellsha” or the address in Google Maps or Waze. Placeholder: add the nearest landmark and which gate to use.",
    parking: "Placeholder: say how many cars fit inside and where the rest should park.",
    map_query: "Lot 8, 107 Morena St., Villa Verde Subd., Novaliches, Quezon City",
  });
}

function seedReviews(): void {
  const samples = [
    ["Placeholder Guest A", "birthday", "Placeholder review. Replace with a real guest's words about their birthday party."],
    ["Placeholder Guest B", "baptism", "Placeholder review. Replace with a real guest's words about their baptism reception."],
    ["Placeholder Guest C", "wedding", "Placeholder review. Replace with a real couple's words about their wedding."],
    ["Placeholder Guest D", "reunion", "Placeholder review. Replace with a real family's words about their reunion."],
    ["Placeholder Guest E", "stay", "Placeholder review. Replace with a real guest's words about their overnight stay."],
  ];
  for (const [guest_name, occasion, text] of samples) {
    insertReview({ guest_name, occasion, text, rating: 5, published: true, is_placeholder: true });
  }
}

function seedInquiries(): void {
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
    insertInquiry({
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

function seedBlackouts(): void {
  const w0 = nextMonday(todayManila());
  const w3 = addDays(w0, 21);
  const w4 = addDays(w0, 28);
  insertBlackout({ start_at: `${w3}T14:00`, end_at: `${addDays(w3, 2)}T12:00`, reason: "Booked on Airbnb", source: "airbnb" });
  insertBlackout({ start_at: `${addDays(w4, 1)}T08:00`, end_at: `${addDays(w4, 1)}T17:00`, reason: "Maintenance", source: "maintenance" });
}

export function seedDatabase(): void {
  saveSettings(DEFAULT_SETTINGS);
  for (const p of SEED_PACKAGES) createPackage(p);
  seedContent();
  seedReviews();
  seedInquiries();
  seedBlackouts();
}
