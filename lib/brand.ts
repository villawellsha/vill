// Everything that names the brand lives here.
//
// SPEC-07 assumption 1: this is the villa's own shop (Villa Wellsha Events and
// Staycation). Only the name is known. Contact details and social links are
// left EMPTY on purpose: the site shows none rather than made-up ones. Fill
// them in here when the owner supplies the real ones; every place that shows
// them appears by itself once a value is set.
export type Brand = {
  name: string;
  tagline: string;
  description: string;
  /** Order codes look like BL-2612-0001 (unchanged: inventory already records sales by this code). */
  orderPrefix: string;
  contact: { email: string; mobile: string; hours: string };
  social: { label: string; handle: string; href: string }[];
};

export const brand: Brand = {
  name: "Villa Wellsha Shop",
  tagline: "The online shop of Villa Wellsha Events and Staycation",
  description: "The online shop of Villa Wellsha Events and Staycation. Order online and pay by cash on delivery or GCash.",
  orderPrefix: "BL",
  contact: { email: "", mobile: "", hours: "" },
  social: [],
};

export const hasContact = (): boolean => !!(brand.contact.email || brand.contact.mobile || brand.contact.hours);
