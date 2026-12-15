// Rows as stored (section 3 of the spec).
export type Hall = { id: number; name: string; capacity: number; active: number };

export type Pricing = "flat" | "per_guest" | "base_plus_extra";

export type Package = {
  id: number;
  code: string;
  name: string;
  group_name: "celebrate" | "stay";
  summary: string;
  inclusions: string; // JSON array of strings
  hall_id: number | null;
  rooms_needed: number;
  pricing: Pricing;
  price: number;
  base_guests: number | null;
  extra_guest_fee: number | null;
  min_guests: number;
  max_guests: number;
  damage_deposit: number;
  image: string;
  active: number;
  sort_order: number;
};

export type Slot = {
  id: number;
  package_id: number;
  label: string;
  start_time: string;
  end_time: string;
  ends_next_day: number;
  active: number;
};

export type BookingStatus = "pending" | "confirmed" | "completed" | "cancelled";

export type Booking = {
  id: number;
  code: string;
  token_hash: string;
  package_id: number;
  slot_id: number;
  hall_id: number | null;
  rooms_needed: number;
  event_date: string;
  start_at: string;
  end_at: string;
  guests: number;
  occasion: string | null;
  customer_name: string;
  mobile: string;
  email: string | null;
  notes: string | null;
  package_snapshot: string;
  slot_snapshot: string;
  price_total: number;
  deposit_due: number;
  damage_deposit: number;
  status: BookingStatus;
  source: "online" | "staff";
  admin_notes: string | null;
  cancel_reason: string | null;
  idempotency_key: string;
  created_at: string;
  updated_at: string;
  /** Who took a staff booking. Null for website bookings and older rows. */
  staff_name: string | null;
  cancelled_at: string | null;
};

export type EnquiryStatus = "new" | "replied" | "booked" | "closed";

export type Enquiry = {
  id: number;
  name: string;
  mobile: string;
  occasion: string;
  preferred_date: string | null;
  guests: number | null;
  message: string;
  status: EnquiryStatus;
  notes: string | null;
  handled_by: string | null;
  booking_id: number | null;
  created_at: string;
  updated_at: string;
};

export type PaymentKind = "deposit" | "balance" | "full" | "damage_deposit" | "damage_refund" | "refund" | "credit";

export type Payment = {
  id: number;
  booking_id: number;
  kind: PaymentKind;
  amount: number;
  method: "gcash" | "cash";
  reference: string | null;
  status: "submitted" | "verified" | "rejected";
  note: string | null;
  created_at: string;
  verified_at: string | null;
};

export type Block = { id: number; hall_id: number | null; start_at: string; end_at: string; reason: string; created_at: string };

export type Settings = {
  gcashNumber: string;
  gcashName: string;
  depositPercent: number;
  fullPaymentDays: number;
  prepMinutes: number;
  guestRoomsTotal: number;
  maxDaysAhead: number;
};
