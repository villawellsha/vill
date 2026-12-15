// Site copy. Edit here; it is not editable from the admin.
//
// The shop carries the villa's name (SPEC-07 assumption 1), so nothing here may
// state a fact about the villa or its products that the owner has not supplied.
// What is written below only describes how this website itself works (how to
// pay, how shipping is charged). The brand story and the photo gallery are
// empty until the owner provides real text and real photographs; their sections
// do not appear while they are empty.
export type SiteCopy = {
  hero: { eyebrow: string; promise: string; body: string };
  /** Null = no story band on the homepage. */
  story: null | { title: string; paragraphs: string[]; image: string; imageAlt: string; points: string[] };
  /** Empty = no gallery on the homepage. */
  gallery: { image: string; alt: string }[];
  /** Extra lines for the Shipping tab, above the fees (which come from settings). */
  shipping: string[];
  faqs: { q: string; a: string }[];
};

export const site: SiteCopy = {
  hero: {
    eyebrow: "Villa Wellsha Events and Staycation",
    promise: "Order online.",
    body: "Choose what you like, then pay by cash on delivery or GCash.",
  },
  story: null,
  gallery: [],
  shipping: ["Pay with cash on delivery or GCash. We text you to confirm every order before it ships."],
  faqs: [
    { q: "How do I pay?", a: "Choose cash on delivery and pay the rider, or send the total by GCash at checkout and type in the reference number. There is no card payment yet." },
    { q: "How much is shipping?", a: "Shipping depends on where you are and is shown at checkout as soon as you choose your province. Orders over the free-shipping amount ship free anywhere in the Philippines." },
  ],
};
