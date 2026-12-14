export const PACKAGE_KINDS = ["event", "stay"] as const;
export type PackageKind = (typeof PACKAGE_KINDS)[number];

export const OCCASIONS = [
  { slug: "birthday", label: "Birthdays", singular: "Birthday party" },
  { slug: "baptism", label: "Baptisms", singular: "Baptism" },
  { slug: "wedding", label: "Weddings", singular: "Wedding" },
  { slug: "reunion", label: "Family Reunions", singular: "Family reunion" },
  { slug: "corporate", label: "Corporate Meetings", singular: "Corporate meeting" },
  { slug: "stay", label: "Overnight Stays", singular: "Overnight stay" },
] as const;
export type OccasionSlug = (typeof OCCASIONS)[number]["slug"];
export const OCCASION_SLUGS = OCCASIONS.map((o) => o.slug) as [OccasionSlug, ...OccasionSlug[]];
export function occasionLabel(slug: string | null | undefined): string {
  return OCCASIONS.find((o) => o.slug === slug)?.singular ?? (slug || "—");
}

export const BOOKING_STATUSES = [
  "pending",
  "confirmed",
  "ongoing",
  "completed",
  "declined",
  "cancelled",
] as const;
export type BookingStatus = (typeof BOOKING_STATUSES)[number];
export const BLOCKING_STATUSES: BookingStatus[] = ["confirmed", "ongoing", "completed"];

export const BOOKING_SOURCES = ["website", "facebook", "phone", "walk_in", "airbnb", "other"] as const;
export type BookingSource = (typeof BOOKING_SOURCES)[number];

export const BLACKOUT_SOURCES = ["airbnb", "maintenance", "owner", "other"] as const;
export type BlackoutSource = (typeof BLACKOUT_SOURCES)[number];

export const PAYMENT_KINDS = ["deposit", "balance", "other"] as const;
export type PaymentKind = (typeof PAYMENT_KINDS)[number];
export const PAYMENT_METHODS = ["gcash", "cash", "bank"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const INQUIRY_TYPES = ["message", "consultation", "quote"] as const;
export type InquiryType = (typeof INQUIRY_TYPES)[number];
export const INQUIRY_STATUSES = ["new", "contacted", "won", "lost"] as const;
export type InquiryStatus = (typeof INQUIRY_STATUSES)[number];

export interface Package {
  id: number;
  slug: string;
  name: string;
  kind: PackageKind;
  tagline: string;
  description: string;
  occasions: string[];
  start_time: string;
  end_time: string;
  end_day_offset: number;
  included_pax: number;
  max_pax: number;
  extra_pax_fee: number;
  base_rate: number;
  weekend_rate: number;
  inclusions: string[];
  photos: string[];
  sort: number;
  active: boolean;
}
export type PackageInput = Omit<Package, "id">;

export interface Blackout {
  id: number;
  start_at: string;
  end_at: string;
  reason: string;
  source: BlackoutSource;
}

export interface Booking {
  id: number;
  code: string;
  package_id: number;
  kind: PackageKind;
  occasion: string;
  guest_name: string;
  mobile: string;
  email: string | null;
  pax: number;
  requests: string;
  start_at: string;
  end_at: string;
  units: number;
  subtotal: number;
  extra_pax_total: number;
  total: number;
  price_override_note: string | null;
  deposit_due: number;
  status: BookingStatus;
  status_reason: string | null;
  source: BookingSource;
  created_at: string;
  decided_at: string | null;
}
/** Booking plus the joined package name and the sum of its payments. */
export interface BookingRow extends Booking {
  package_name: string;
  paid: number;
}

export interface Payment {
  id: number;
  booking_id: number;
  kind: PaymentKind;
  amount: number;
  method: PaymentMethod;
  ref: string | null;
  received_at: string;
}

export interface Inquiry {
  id: number;
  type: InquiryType;
  name: string;
  mobile: string;
  email: string | null;
  occasion: string | null;
  preferred_date: string | null;
  pax: number | null;
  budget: string | null;
  message: string;
  status: InquiryStatus;
  notes: string;
  created_at: string;
}

export interface Review {
  id: number;
  guest_name: string;
  occasion: string;
  text: string;
  rating: number;
  published: boolean;
  is_placeholder: boolean;
}

export interface Settings {
  gcash_name: string;
  gcash_number: string;
  deposit_percent: number;
  buffer_hours: number;
  weekend_days: number[];
  business_name: string;
  address: string;
  mobile_1: string;
  mobile_2: string;
  landline: string;
  email: string;
  facebook_url: string;
  airbnb_url: string;
  /** While true, public prices are labelled as sample rates. */
  rates_are_placeholder: boolean;
}

export interface AboutContent {
  heading: string;
  body: string;
  host: string;
  included: string[];
  is_placeholder: boolean;
}
export interface Faq {
  q: string;
  a: string;
}
export interface Stat {
  value: string;
  label: string;
  is_placeholder: boolean;
}
export interface GalleryImage {
  src: string;
  alt: string;
  is_placeholder: boolean;
}
export interface LocationContent {
  directions: string;
  parking: string;
  map_query: string;
}
export interface ContentMap {
  about: AboutContent;
  faqs: Faq[];
  stats: Stat[];
  badges: string[];
  gallery: GalleryImage[];
  location: LocationContent;
  hero_image: string;
}
export type ContentKey = keyof ContentMap;
