// ─────────────────────────────────────────────────────────────────────────────
//  WELLSHA — everything written on the website lives in this one file.
//
//  How to edit:
//    • Change the words between the "quotation marks". Keep the quotation
//      marks and the comma at the end of the line.
//    • A field left as "" (empty) or starting with TODO is hidden on the site.
//      Nothing breaks: the section, card or line simply does not appear.
//    • After saving, the site rebuilds itself on Vercel in about a minute.
//
//  The README has a longer "How to edit your site" guide.
// ─────────────────────────────────────────────────────────────────────────────

import type { SiteContent } from "./types";

export const site: SiteContent = {
  // ── Your business details ─────────────────────────────────────────────────
  business: {
    name: "Wellsha",
    tagline: "Event place and Airbnb stay",
    address: {
      street: "Lot 8, 107 Morena St.",
      subdivision: "Villa Verde Subd.",
      district: "Novaliches",
      city: "Quezon City",
      postalCode: "", // empty: not shown
    },
    // Add a second mobile number as another line: ["0918 423 2041", "09XX XXX XXXX"]
    mobile: ["0918 423 2041"],
    landline: "(02) 7003 5639",
    email: "", // empty: not shown
    facebookUrl: "https://www.facebook.com/profile.php?id=61596502942921",
    messengerUrl: "https://m.me/61596502942921",
    airbnbUrl: "", // empty: paste your Airbnb listing link to show a button
    mapsUrl:
      "https://www.google.com/maps/search/?api=1&query=Lot+8%2C+107+Morena+St.%2C+Villa+Verde+Subd.%2C+Novaliches%2C+Quezon+City",
    hours: "", // empty: for example "Open daily, 8am to 10pm"
    geo: { lat: "", lng: "" }, // empty: map pin coordinates, if you know them
  },

  // ── Menu at the top of the page ───────────────────────────────────────────
  nav: {
    links: [
      { label: "Occasions", href: "#occasions" },
      { label: "Gallery", href: "#gallery" },
      { label: "Packages", href: "#packages" },
      { label: "About", href: "#about" },
      { label: "Contact", href: "#contact" },
    ],
    cta: "Check your date",
  },

  // ── The first thing visitors see ──────────────────────────────────────────
  hero: {
    headline: "Hold your celebration at Wellsha in Novaliches, then stay the night.",
    subline:
      "Wellsha is an event place and an Airbnb stay in Novaliches, Quezon City. Send us your date and occasion, and we'll tell you if it is open.",
    primaryCta: "Check your date",
    secondaryCta: "See the space",
    image: {
      src: "/photos/hero.jpg",
      alt: "The garden pool at Villa Wellsha with two loungers under the trees",
    },
  },

  // ── The six occasion cards ────────────────────────────────────────────────
  servicesIntro: {
    eyebrow: "Occasions",
    heading: "One address for the days that matter",
    intro:
      "Tell us the occasion and the date. We'll tell you whether the place is free.",
  },
  services: [
    {
      title: "Birthday parties",
      description:
        "A place for the candles, the games and the long table of food.",
      occasion: "Birthday party",
      image: {
        src: "/photos/service-birthdays.jpg",
        alt: "Placeholder for a photo of a birthday party at Wellsha",
      },
    },
    {
      title: "Baptisms",
      description:
        "Gather the ninongs, ninangs and the whole family after the church.",
      occasion: "Baptism",
      image: {
        src: "/photos/service-baptisms.jpg",
        alt: "Placeholder for a photo of a baptism reception at Wellsha",
      },
    },
    {
      title: "Weddings",
      description:
        "A reception with both families together in one place.",
      occasion: "Wedding",
      image: {
        src: "/photos/service-weddings.jpg",
        alt: "Placeholder for a photo of a wedding reception at Wellsha",
      },
    },
    {
      title: "Family reunions",
      description:
        "Bring every branch of the family together, and stay the night if you like.",
      occasion: "Family reunion",
      image: {
        src: "/photos/service-reunions.jpg",
        alt: "Placeholder for a photo of a family reunion at Wellsha",
      },
    },
    {
      title: "Company meetings and team events",
      description:
        "A quiet place away from the office, with fast Wi-Fi for the work part.",
      occasion: "Company meeting or team event",
      image: {
        src: "/photos/service-company.jpg",
        alt: "Placeholder for a photo of a company meeting at Wellsha",
      },
    },
    {
      title: "Overnight stay",
      description:
        "An Airbnb-style stay guests describe as cozy, clean and quiet.",
      occasion: "Overnight stay",
      image: {
        src: "/photos/service-stay.jpg",
        alt: "Placeholder for a photo of the overnight stay at Wellsha",
      },
    },
  ],

  // ── What guests say about the stay (not quotes, just what you hear) ───────
  highlightsIntro: "What our guests tell us about the stay",
  highlights: ["Cozy", "Clean", "Quiet", "Fast Wi-Fi", "Host replies within minutes"],

  // ── About ─────────────────────────────────────────────────────────────────
  about: {
    eyebrow: "About",
    heading: "One host, one address, every occasion",
    paragraphs: [
      "Wellsha is an event place and Airbnb stay inside Villa Verde Subdivision in Novaliches. Families book it for birthdays, baptisms, weddings and reunions. Companies book it for meetings and team days.",
      "You deal with the host directly. Guests who stay overnight tell us the place is cozy, clean and quiet, and that messages get an answer within minutes.",
    ],
    ownerName: "", // empty: your name, if you want it shown under the text
    ownerStory: "", // empty: one short paragraph on who you are and why you opened Wellsha
    image: {
      src: "/photos/about.jpg",
      alt: "Placeholder for a portrait photo of the host at Wellsha",
    },
  },

  // ── Photo gallery (8 to 12 photos) ────────────────────────────────────────
  galleryIntro: {
    eyebrow: "Gallery",
    heading: "See the space",
    intro: "Tap any photo to view it full screen.",
  },
  gallery: [
    { src: "/photos/gallery-01.jpg", alt: "Placeholder for a photo of Wellsha from the street", caption: "The front of Wellsha" },
    { src: "/photos/gallery-02.jpg", alt: "Placeholder for a photo of the entrance", caption: "The entrance" },
    { src: "/photos/gallery-03.jpg", alt: "Placeholder for a photo of the main event space", caption: "The main event space" },
    { src: "/photos/gallery-04.jpg", alt: "Placeholder for a photo of tables set for a celebration", caption: "Set for a celebration" },
    { src: "/photos/gallery-05.jpg", alt: "Placeholder for a photo of the space set up for a meeting", caption: "Set for a meeting" },
    { src: "/photos/gallery-06.jpg", alt: "Placeholder for a photo of the dining area", caption: "Where everyone eats" },
    { src: "/photos/gallery-07.jpg", alt: "Placeholder for a photo of the sleeping area", caption: "Where you sleep" },
    { src: "/photos/gallery-08.jpg", alt: "Placeholder for a photo of the living area", caption: "Where you unwind" },
    { src: "/photos/gallery-09.jpg", alt: "Placeholder for a photo of Wellsha in the evening", caption: "Wellsha in the evening" },
  ],

  // ── Packages ──────────────────────────────────────────────────────────────
  //  price: leave "" to show the priceNote instead. Type a real price, for
  //  example "₱12,000", and it appears on the card.
  //  bullets: any bullet starting with TODO is hidden. Replace the TODO lines
  //  with what the package really includes.
  pricing: {
    eyebrow: "Packages",
    heading: "Three ways to book Wellsha",
    intro:
      "We quote each booking personally. Send your date and we'll reply with the rate.",
    tiers: [
      {
        name: "Venue only",
        forWho: "For hosts who plan to arrange the food, decor and program themselves.",
        price: "",
        priceNote: "Ask for today's rate",
        bullets: [
          "The event space, booked for your occasion",
          "You arrange the food, decor and program",
          "A direct line to the host while you plan",
          "Suits birthdays, baptisms and company meetings",
          "TODO: how many hours the booking covers",
          "TODO: what is included, such as tables and chairs",
        ],
        cta: "Ask about venue only",
        popular: false,
      },
      {
        name: "Celebration package",
        forWho: "For families who want the day arranged with less to carry.",
        price: "",
        priceNote: "Ask for today's rate",
        bullets: [
          "One booking for the venue and the celebration",
          "Less for the family to arrange and carry",
          "A direct line to the host while you plan",
          "Suits birthdays, baptisms, weddings and reunions",
          "TODO: what the package includes",
          "TODO: how many hours the booking covers",
        ],
        cta: "Ask about this package",
        popular: true,
      },
      {
        name: "Celebrate and stay",
        forWho: "For guests coming from far, or parties that run late.",
        price: "",
        priceNote: "Ask for today's rate",
        bullets: [
          "Your event and an overnight stay in one booking",
          "No drive home after the party",
          "The stay guests call cozy, clean and quiet",
          "The fast Wi-Fi guests mention",
          "TODO: how many guests can sleep over",
          "TODO: check-in and check-out times",
        ],
        cta: "Ask about celebrate and stay",
        popular: false,
      },
    ],
  },

  // ── Wording used when the booking system is linked ────────────────────────
  //  Once the site is linked to the booking system, the Packages section shows
  //  the packages, prices, guest limits, time slots and inclusions entered
  //  THERE, and the cards above are kept as the fallback. Change a price in the
  //  booking system, not here. These lines are only the words around them.
  booking: {
    heading: "Packages and rates",
    intro: "Rates and time slots come straight from our booking calendar.",
    noPriceNote: "Ask for today's rate",
    bookCta: "Book this package",
    sourceNote: "From our booking system",
    asOfLabel: "as of",
    guestsBetween: "{min} to {max} guests",
    guestsUpTo: "Up to {max} guests",
    guestsFrom: "{min} guests or more",
    guestsExactly: "{max} guests",
    timeTo: "to",
    nextDay: "the next day",
    dateCheck: {
      heading: "Is your date open?",
      intro: "Pick a date to see which packages are open.",
      label: "Your date",
      button: "Check this date",
      checking: "Checking…",
      resultHeading: "{date}",
      available: "Available",
      taken: "Not available",
      bookDate: "Book this date",
      empty: "No packages are listed for that date. Send us a message and we'll help.",
      failed:
        "We couldn't check the calendar just now. Send us your date in the form below and we'll confirm it.",
      invalid: "Please pick a date from the calendar.",
      past: "Please pick today or a later date.",
    },
    form: { dateLabel: "Preferred date", guestsLabel: "Number of guests" },
  },

  // ── Questions and answers ─────────────────────────────────────────────────
  //  A question whose answer still starts with TODO is hidden. Replace the
  //  TODO line with your real answer and the question appears.
  faqHeading: "Before you book",
  faq: [
    {
      question: "How do I reserve a date?",
      answer:
        "Send the form below, call 0918 423 2041 or message us on Facebook with your date and occasion. We'll tell you if the date is open and what happens next.",
    },
    {
      question: "Is there a deposit, and how do I pay?",
      answer: "TODO: deposit amount, when the balance is due, and how guests can pay",
    },
    {
      question: "What can we bring in?",
      answer: "TODO: your rules on outside food, caterers, decor, sound systems and drinks",
    },
    {
      question: "How do we get there, and is there parking?",
      answer: "TODO: landmarks and directions to Villa Verde Subd., and where guests can park",
    },
    {
      question: "What if we need to cancel or move the date?",
      answer: "TODO: your cancellation and rebooking policy",
    },
  ],

  // ── Guest reviews ─────────────────────────────────────────────────────────
  //  This list starts empty, and the whole reviews section stays hidden until
  //  you add a real one. To add a review, copy the example between the lines
  //  below, paste it inside the square brackets of `testimonials`, remove the
  //  two slashes at the start of each line, and fill in the real words.
  //
  //  ---------------------------------------------------------------
  //  {
  //    quote: "Paste the guest's own words here, exactly as they wrote them.",
  //    name: "Maria S.",              // full name, or first name and initial
  //    occasion: "Baptism reception", // what they booked
  //    date: "March 2026",            // month and year
  //  },
  //  ---------------------------------------------------------------
  //
  //  Only paste reviews real guests gave you, with their permission.
  proofHeading: "From guests who booked",
  testimonials: [],

  // One number that matters, for example { value: "120", label: "events hosted" }.
  // Leave both empty to hide it. Only use a number you can back up.
  proofNumber: { value: "", label: "" },

  // Logos of companies that booked, if they agree: { src: "/logos/name.svg", alt: "Company name" }
  clientLogos: [],

  // ── Contact section ───────────────────────────────────────────────────────
  contact: {
    eyebrow: "Contact",
    heading: "Check your date",
    subline:
      "Tell us the date and the occasion. We'll text or call you back.",
    occasions: [
      "Birthday party",
      "Baptism",
      "Wedding",
      "Family reunion",
      "Company meeting or team event",
      "Overnight stay",
      "Something else",
    ],
  },

  // ── How the site appears on Google and when shared on Facebook ────────────
  seo: {
    title: "Wellsha | Event place and Airbnb stay in Novaliches, Quezon City",
    description:
      "Wellsha is an event place and Airbnb stay in Novaliches, Quezon City for birthdays, baptisms, weddings, family reunions and company events. Check your date today.",
    ogImage: "/og.jpg",
  },
};
