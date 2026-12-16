// All site copy lives here (spec assumption 12). Edit this file to change the
// words on the public site; it is not editable from the admin in this version.
//
// RULE: state nothing about the villa that the owner has not confirmed.
// No amenities, awards, reviews, ratings or guest counts beyond what is here.

export const site = {
  // ── Facts from the owner's current site (spec 2.1). Use exactly. ─────────
  name: "Villa Wellsha Events and Staycation",
  shortName: "Villa Wellsha",
  address: "Lot 8 Block 8, No. 107 Morena St., Villa Verde Homes, Novaliches, Quezon City",
  mobile: "0968 273 8715",
  mobileHref: "tel:+639682738715",
  email: "villawellsha@gmail.com",
  mapsHref:
    "https://www.google.com/maps/search/?api=1&query=" +
    encodeURIComponent("Lot 8 Block 8, No. 107 Morena St., Villa Verde Homes, Novaliches, Quezon City"),

  tagline: "Events and staycation in Novaliches, Quezon City",

  hero: {
    eyebrow: "Novaliches, Quezon City",
    title: "A private villa for the days worth gathering for.",
    promise: "Pick your date, see the exact price, and reserve with a GCash deposit in a few minutes.",
    image: "/photos/villa/hero.jpg",
    imageAlt: "The garden path at Villa Wellsha lit with string lights in the evening",
  },

  welcome: {
    title: "Stay and celebrate, all in one place",
    paragraphs: [
      "Villa Wellsha is an events and staycation villa in Villa Verde Homes, Novaliches. Book a hall for a celebration or a company day, bring the family for a day-use staycation, or stay the night.",
      "Each booking reserves its own hall and guest rooms. The pool, kitchen and courtyard are shared spaces of the villa.",
    ],
    image: "/photos/villa/welcome.jpg",
    imageAlt: "The entrance doors at Villa Wellsha",
  },

  groups: {
    celebrate: {
      title: "Celebrate",
      intro: "Halls for parties, family occasions and company days.",
    },
    stay: {
      title: "Stay",
      intro: "Day-use staycations for the group, and rooms for the night.",
    },
  },

  // Occasions guests can choose on the booking form. These are suggestions
  // for the form, not claims about past events.
  occasions: ["Birthday", "Christening", "Wedding", "Anniversary", "Reunion", "Company event", "Staycation", "Other"],
  occasionsIntro: "Tell us the occasion when you book and we will have the right space ready for you.",

  // Offers page. Only the owner's stated terms; add real promos here later.
  offers: [
    {
      title: "Reserve with a 50% deposit",
      body: "Hold your date by sending half of the package price by GCash. The balance and the refundable damage deposit are due 24 hours before your booking starts.",
    },
    {
      title: "Keep your deposit as a rebooking credit",
      body: "Cancel 30 or more days ahead and your deposit is kept as a credit toward a new date. Message us and our staff will apply it.",
    },
  ],
  offersNote: "There are no seasonal promos at the moment. When one is running, it will be listed here.",

  paymentTerms: [
    "Reserve with a 50% deposit by GCash.",
    "The balance and the refundable damage deposit are due 24 hours before the booking starts.",
    "A booking made within 2 days of its date is paid in full to confirm.",
    "Online bookings open from tomorrow. For a same-day booking, please call us.",
  ],

  // House rules. PLACEHOLDER WORDING: these restate the booking terms in this
  // system. The owner should replace or extend them with the villa's own rules.
  houseRules: [
    {
      title: "Your reservation",
      items: [
        "Your date is held when you submit your booking with a GCash reference. It is confirmed once our staff verify the payment.",
        "If the payment cannot be verified, the booking is cancelled and the date is released.",
        "The balance and the damage deposit are due 24 hours before your booking starts.",
      ],
    },
    {
      title: "Your time slot",
      items: [
        "Your booking covers the time slot you chose. Please arrive and finish within it: the villa is prepared for the next guests right after.",
        "The number of guests must stay within the limits of your package.",
        "Your booking reserves the hall and guest rooms listed for your package. The pool, kitchen and courtyard are shared spaces.",
      ],
    },
    {
      title: "Damage deposit",
      items: [
        "The damage deposit is separate from the package price and is refundable.",
        "It is returned after your booking. If something is damaged, part or all of it may be kept, and our staff will tell you why.",
      ],
    },
    {
      title: "Changes and cancellations",
      items: [
        "Cancel 30 or more days before your date and your deposit is kept as a credit toward a new booking.",
        "For other changes and cancellations, please call or message us. Refunds and credits are decided by our staff.",
      ],
    },
  ],
  cancellationPolicy: "Cancel 30 or more days ahead and your deposit is kept as a rebooking credit.",

  privacy: {
    intro: "This notice explains what this website collects when you make a booking and how it is used.",
    sections: [
      {
        title: "What we collect",
        body: "When you book we ask for your name, mobile number, an optional email address, the occasion, any notes you add, and the GCash reference number of your payment. We do not ask for or store your GCash PIN, card details or screenshots.",
      },
      {
        title: "How we use it",
        body: "We use these details only to manage your booking: to verify your payment, to prepare the villa for your date, and to contact you about your booking.",
      },
      {
        title: "Who can see it",
        body: "Only the villa's staff can see your details. Your booking page can be opened only with the private link you receive after booking, so keep that link to yourself.",
      },
      {
        title: "Your choices",
        body: "To correct your details or ask us to delete them, call or email us using the contact details on this site.",
      },
    ],
  },

  gallery: [
    { src: "/photos/villa/gallery-lounge.jpg", alt: "The Lounge / Living Hall set with round tables and a stage", caption: "Lounge / Living Hall" },
    { src: "/photos/villa/gallery-long-hall.jpg", alt: "The Long Hall set with tables and a flower backdrop", caption: "Long Hall + Veranda Dining" },
    { src: "/photos/villa/gallery-room.jpg", alt: "A guest room with a made bed", caption: "Guest rooms" },
    { src: "/photos/villa/gallery-pool.jpg", alt: "The garden pool with two loungers under the trees", caption: "Pool" },
    { src: "/photos/villa/gallery-courtyard.jpg", alt: "The garden path lit with string lights in the evening", caption: "Courtyard" },
    { src: "/photos/villa/gallery-kitchen.jpg", alt: "The kitchen with its breakfast bar", caption: "Kitchen" },
  ],

  closing: {
    title: "Ready when you are",
    body: "Check your date, choose a package, and reserve it with a GCash deposit.",
  },
};

export type Site = typeof site;
