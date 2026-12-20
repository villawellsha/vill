/**
 * Hand-written to match supabase/migrations. Keep in step with the SQL:
 * each migration that adds a table or function adds it here.
 */
import type { HrRole, Role } from "@/lib/auth/roles";

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Timestamps = { created_at: string; updated_at: string };

export type ProfileRow = Timestamps & {
  id: string;
  email: string | null;
  full_name: string;
  mobile: string;
  role: Role;
  hr_role: HrRole;
  created_by: string | null;
  updated_by: string | null;
};

export type AuditLogRow = Timestamps & {
  id: string;
  actor_id: string | null;
  actor_role: string | null;
  action: string;
  table_name: string | null;
  record_id: string | null;
  before: Json | null;
  after: Json | null;
  note: string | null;
};

export type SettingRow = Timestamps & {
  id: string;
  key: string;
  value: Json;
  is_public: boolean;
  created_by: string | null;
  updated_by: string | null;
};

export type NotificationRow = Timestamps & {
  id: string;
  user_id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  dedupe_key: string | null;
  email_status: "not_requested" | "not_configured" | "pending" | "sent" | "failed";
  read_at: string | null;
};

export type PropertyKind = "residential" | "commercial" | "mixed";
export type UnitType = "house" | "apartment" | "room" | "commercial";
export type RentMode = "whole" | "by_bed";
export type InventoryStatus = "draft" | "available" | "reserved" | "occupied" | "notice" | "maintenance" | "inactive";

export type OwnerRow = Timestamps & {
  id: string;
  name: string;
  contact: string;
  notes: string;
  created_by: string | null;
  updated_by: string | null;
};

export type PropertyRow = Timestamps & {
  id: string;
  name: string;
  owner_id: string | null;
  kind: PropertyKind;
  address: string;
  area: string;
  area_slug: string;
  latitude: number | null;
  longitude: number | null;
  house_rules: string;
  internal_notes: string;
  created_by: string | null;
  updated_by: string | null;
};

type PropertyWrite = {
  name?: string;
  owner_id?: string | null;
  kind?: PropertyKind;
  address?: string;
  area?: string;
  latitude?: number | null;
  longitude?: number | null;
  house_rules?: string;
  internal_notes?: string;
};

/** Rent, deposit months, advance months and holding fee: set on a unit or a bed (rule 11). */
type Terms = {
  monthly_rent_centavos: number | null;
  deposit_months: number;
  advance_months: number;
  holding_fee_centavos: number;
  bookable_online: boolean;
};

export type UnitRow = Timestamps &
  Terms & {
    id: string;
    property_id: string;
    code: string;
    name: string;
    type: UnitType;
    rent_mode: RentMode;
    floor_area_sqm: number | null;
    capacity: number | null;
    description: string;
    inclusions: string;
    status: InventoryStatus;
    available_from: string | null;
    published: boolean;
    created_by: string | null;
    updated_by: string | null;
  };

type UnitWrite = Partial<Terms> & {
  code?: string;
  name?: string;
  type?: UnitType;
  rent_mode?: RentMode;
  floor_area_sqm?: number | null;
  capacity?: number | null;
  description?: string;
  inclusions?: string;
};

export type BedRow = Timestamps &
  Terms & {
    id: string;
    unit_id: string;
    code: string;
    label: string;
    status: InventoryStatus;
    available_from: string | null;
    published: boolean;
    created_by: string | null;
    updated_by: string | null;
  };

type BedWrite = Partial<Terms> & { code?: string; label?: string };

export type UnitMediaRow = Timestamps & {
  id: string;
  unit_id: string | null;
  bed_id: string | null;
  path: string;
  thumb_path: string | null;
  caption: string;
  sort_order: number;
  is_cover: boolean;
  created_by: string | null;
  updated_by: string | null;
};

export type PropertyStaffRow = Timestamps & {
  id: string;
  property_id: string;
  profile_id: string;
  created_by: string | null;
  updated_by: string | null;
};

export type StatusLogRow = Timestamps & {
  id: string;
  unit_id: string | null;
  bed_id: string | null;
  property_id: string;
  old_status: InventoryStatus | null;
  new_status: InventoryStatus;
  source: "created" | "manual" | "lease" | "reservation" | "derived" | "ticket" | "system";
  reason: string;
  actor_id: string | null;
};

export type ListingCategory = "house" | "commercial" | "bed";

/** One row of the view rentals.listings: a unit rented whole, or a bed, that a visitor may see (rule 4). */
export type ListingRow = {
  listing_id: string;
  kind: "unit" | "bed";
  unit_id: string;
  bed_id: string | null;
  property_id: string;
  title: string;
  unit_type: UnitType;
  category: ListingCategory;
  property_name: string;
  area: string;
  area_slug: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  house_rules: string;
  description: string;
  inclusions: string;
  floor_area_sqm: number | null;
  capacity: number | null;
  monthly_rent_centavos: number;
  deposit_months: number;
  advance_months: number;
  holding_fee_centavos: number;
  books_online: boolean;
  status: "available" | "notice";
  available_from: string | null;
  cover_path: string | null;
};

export type ListingAreaRow = { area_slug: string; area: string; listing_count: number };

/** rentals.move_in_cost(): the breakdown of rule 44, in whole centavos. */
export type MoveInCost = {
  monthly_rent_centavos: number;
  deposit_months: number;
  advance_months: number;
  holding_fee_centavos: number;
  deposit_centavos: number;
  advance_centavos: number;
  first_rent_centavos: number;
  total_centavos: number;
  due_at_move_in_centavos: number;
};

export type FavoriteRow = Timestamps & {
  id: string;
  profile_id: string;
  unit_id: string | null;
  bed_id: string | null;
};

export type InquiryRow = Timestamps & {
  id: string;
  profile_id: string | null;
  name: string;
  mobile: string;
  email: string;
  mobile_key: string;
  unit_id: string | null;
  bed_id: string | null;
  message: string;
  source: "website" | "walk_in" | "phone" | "social" | "referral" | "other";
  status: "new" | "contacted" | "viewing" | "applied" | "won" | "lost";
  assigned_to: string | null;
  lost_reason: string;
  notes: string;
  consent_at: string | null;
  created_by: string | null;
  updated_by: string | null;
};

type InquiryWrite = {
  name?: string;
  mobile?: string;
  email?: string;
  unit_id?: string | null;
  bed_id?: string | null;
  message?: string;
  source?: InquiryRow["source"];
  status?: InquiryRow["status"];
  assigned_to?: string | null;
  notes?: string;
};

export type ViewingSlotRow = Timestamps & {
  id: string;
  property_id: string;
  starts_at: string;
  ends_at: string;
  capacity: number;
  staff_id: string | null;
  created_by: string | null;
  updated_by: string | null;
};

export type ViewingRow = Timestamps & {
  id: string;
  inquiry_id: string;
  slot_id: string;
  status: "booked" | "done" | "no_show" | "cancelled";
  note: string;
  created_by: string | null;
  updated_by: string | null;
};

export type OpenViewingSlot = { slot_id: string; starts_at: string; ends_at: string; places_left: number };

export type ApplicationStatus = "submitted" | "under_review" | "approved" | "declined" | "withdrawn";

export type ApplicationRow = Timestamps & {
  id: string;
  applicant_id: string;
  unit_id: string | null;
  bed_id: string | null;
  desired_move_in: string;
  stay_months: number | null;
  occupants: number;
  employer_or_business: string;
  id_file_path: string | null;
  status: ApplicationStatus;
  decision_note: string;
  decided_by: string | null;
  decided_at: string | null;
  inquiry_id: string | null;
  consent_at: string;
  created_by: string | null;
  updated_by: string | null;
};

export type ReservationStatus = "pending_payment" | "active" | "converted" | "expired" | "cancelled" | "declined";

export type ReservationRow = Timestamps & {
  id: string;
  unit_id: string | null;
  bed_id: string | null;
  status: ReservationStatus;
  applicant_id: string | null;
  application_id: string | null;
  source: "staff" | "online";
  hold_until: string | null;
  fee_centavos: number;
  note: string;
  closed_reason: string;
  closed_at: string | null;
  closed_by: string | null;
  created_by: string | null;
  booking_code: string | null;
  policy_snapshot: PolicySnapshot | null;
  cost_snapshot: MoveInCost | null;
  desired_move_in: string | null;
  checked_in_at: string | null;
  checked_in_by: string | null;
};

/** One line of a cancellation policy: with at least `min_days` left before move-in, `refund_percent` of the fee goes back. */
export type PolicyTier = { min_days: number; refund_percent: number };

export type CancellationPolicyRow = Timestamps & {
  id: string;
  name: string;
  tiers: PolicyTier[];
  active: boolean;
  created_by: string | null;
};

/** Rule 47: the policy as it stood when the reservation was made. */
export type PolicySnapshot = { policy_id: string; name: string; tiers: PolicyTier[]; taken_at: string };

export type RefundPreview = { paid_centavos: number; refund_percent: number; refund_centavos: number; days_before_move_in: number | null };

export type CheckInLookup = {
  booking_code: string;
  place: string | null;
  name: string;
  status: ReservationStatus;
  move_in: string | null;
  checked_in_at: string | null;
  ready: boolean;
  problem: string | null;
  /** The move-in checklist of the lease, once it is active (build step 15). */
  inspection_id?: string | null;
};

export type BookingEventRow = Timestamps & {
  id: string;
  reservation_id: string;
  event: "created" | "activated" | "converted" | "expired" | "cancelled" | "declined" | "checked_in" | "note";
  actor_id: string | null;
  note: string;
};

export type TenantRow = Timestamps & {
  id: string;
  profile_id: string;
  legal_name: string;
  mobile: string;
  emergency_contact: string;
  id_file_path: string | null;
  notes: string;
  created_by: string | null;
  updated_by: string | null;
};

export type LeaseStatus = "draft" | "active" | "ended" | "cancelled";

export type LeaseRow = Timestamps & {
  id: string;
  unit_id: string | null;
  bed_id: string | null;
  status: LeaseStatus;
  tenant_id: string | null;
  application_id: string | null;
  reservation_id: string | null;
  start_date: string | null;
  end_date: string | null;
  monthly_rent_centavos: number | null;
  due_day: number | null;
  deposit_centavos: number | null;
  advance_centavos: number | null;
  contract_path: string | null;
  notice_date: string | null;
  activated_at: string | null;
  activated_by: string | null;
  ended_at: string | null;
  ended_by: string | null;
  end_reason: string;
  created_by: string | null;
  updated_by: string | null;
};

export type ChargeRow = Timestamps & {
  id: string;
  lease_id: string;
  type: "rent" | "deposit" | "advance" | "utility" | "late_fee" | "damage" | "other";
  period_start: string | null;
  period_end: string | null;
  amount_centavos: number;
  due_date: string;
  status: "unpaid" | "partial" | "paid" | "void";
  description: string;
  source_table: string | null;
  source_id: string | null;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string;
  created_by: string | null;
  paid_centavos: number;
};

export type PaymentMethod = "gateway" | "cash" | "bank" | "ewallet" | "deposit";
export type PaymentStatus = "pending_review" | "confirmed" | "rejected";

export type PaymentRow = Timestamps & {
  id: string;
  order_id: string | null;
  lease_id: string | null;
  reservation_id: string | null;
  payer_id: string | null;
  method: PaymentMethod;
  amount_centavos: number;
  status: PaymentStatus;
  applied_centavos: number;
  refunded_centavos: number;
  target_charge_ids: string[];
  paid_on: string | null;
  reference: string;
  note: string;
  proof_path: string | null;
  gateway_payment_id: string | null;
  received_by: string | null;
  received_at: string | null;
  rejected_reason: string;
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_by: string | null;
};

export type PaymentAllocationRow = Timestamps & {
  id: string;
  payment_id: string;
  charge_id: string;
  amount_centavos: number;
  refund_id: string | null;
  reason: string;
};

export type ReceiptLine = { description: string; amount_centavos: number };

export type ReceiptRow = Timestamps & {
  id: string;
  payment_id: string;
  number: number;
  issued_at: string;
  issued_to: string;
  issued_to_profile: string | null;
  amount_centavos: number;
  method: PaymentMethod;
  lines: ReceiptLine[];
  business: Record<string, string>;
};

export type OrderStatus = "pending" | "paid" | "expired" | "cancelled" | "refunded";

export type OrderRow = Timestamps & {
  id: string;
  payer_id: string;
  purpose: "charges" | "holding_fee";
  lease_id: string | null;
  reservation_id: string | null;
  total_centavos: number;
  status: OrderStatus;
  expires_at: string;
  provider: string | null;
  gateway_reference: string | null;
  checkout_url: string | null;
  paid_at: string | null;
  closed_at: string | null;
};

export type OrderItemRow = Timestamps & {
  id: string;
  order_id: string;
  charge_id: string | null;
  reservation_id: string | null;
  description: string;
  amount_centavos: number;
};

export type RefundStatus = "pending" | "succeeded" | "failed";

export type RefundRow = Timestamps & {
  id: string;
  payment_id: string;
  amount_centavos: number;
  reason: string;
  status: RefundStatus;
  channel: "gateway" | "offline";
  automatic: boolean;
  gateway_refund_id: string | null;
  reference: string;
  approved_by: string | null;
  sent_at: string | null;
  succeeded_at: string | null;
  failed_at: string | null;
  failed_reason: string;
};

export type WebhookEventRow = Timestamps & {
  id: string;
  provider: string;
  event_id: string;
  type: string;
  payload: Json;
  received_at: string;
  processed_at: string | null;
  result: string;
};

export type LedgerEntryRow = Timestamps & {
  id: string;
  occurred_at: string;
  type: "payment" | "refund" | "deposit_received" | "deposit_deduction" | "deposit_refund" | "void";
  amount_centavos: number;
  direction: "in" | "out" | "none";
  lease_id: string | null;
  tenant_id: string | null;
  payment_id: string | null;
  refund_id: string | null;
  deposit_transaction_id: string | null;
  charge_id: string | null;
  note: string;
  created_by: string | null;
};

export type LeaseRequestRow = Timestamps & {
  id: string;
  lease_id: string;
  type: "extension" | "early_move_out";
  requested_date: string;
  reason: string;
  status: "pending" | "approved" | "declined";
  decision_note: string;
  decided_by: string | null;
  decided_at: string | null;
  fee_centavos: number;
  requested_by: string | null;
};

export type AssetCondition = "good" | "fair" | "damaged" | "missing";

export type AssetRow = Timestamps & {
  id: string;
  unit_id: string | null;
  bed_id: string | null;
  name: string;
  category: string;
  serial: string;
  condition: AssetCondition;
  purchase_date: string | null;
  purchase_cost_centavos: number | null;
  notes: string;
  active: boolean;
  created_by: string | null;
  updated_by: string | null;
};

export type AssetConditionLogRow = Timestamps & {
  id: string;
  asset_id: string;
  property_id: string;
  old_condition: AssetCondition | null;
  new_condition: AssetCondition;
  source: "created" | "inspection" | "ticket";
  source_id: string | null;
  note: string;
  actor_id: string | null;
};

export type KeyAction = "issued" | "returned" | "lost" | "replaced";

export type KeyLogRow = Timestamps & {
  id: string;
  seq: number;
  unit_id: string | null;
  bed_id: string | null;
  property_id: string;
  key_label: string;
  action: KeyAction;
  to_whom: string;
  lease_id: string | null;
  note: string;
  actor_id: string | null;
  occurred_at: string;
};

export type MeterType = "electric" | "water";

export type MeterReadingRow = Timestamps & {
  id: string;
  seq: number;
  unit_id: string;
  property_id: string;
  meter_type: MeterType;
  reading: number;
  read_date: string;
  photo_path: string | null;
  is_baseline: boolean;
  previous_reading: number | null;
  previous_read_date: string | null;
  rate_centavos: number | null;
  charge_id: string | null;
  charged_at: string | null;
  charged_by: string | null;
  note: string;
  recorded_by: string | null;
};

export type InspectionKind = "move_in" | "move_out";

/** What completing a move-out checklist did to the deposit (rule 22). */
export type DepositSummary = {
  deposit_before_centavos?: number;
  damages?: { label: string; amount_centavos: number; deducted_centavos: number }[];
  damage_total_centavos?: number;
  damage_charge_centavos?: number;
  damage_charge_id?: string | null;
  charges?: { charge_id: string; label: string; deducted_centavos: number }[];
  charges_deducted_centavos?: number;
  to_refund_centavos?: number;
};

export type InspectionRow = Timestamps & {
  id: string;
  lease_id: string;
  kind: InspectionKind;
  status: "draft" | "completed";
  property_id: string;
  unit_id: string | null;
  bed_id: string | null;
  done_by: string | null;
  completed_at: string | null;
  tenant_acknowledged_at: string | null;
  tenant_acknowledged_by: string | null;
  summary: DepositSummary | null;
  created_by: string | null;
};

export type InspectionItemRow = Timestamps & {
  id: string;
  inspection_id: string;
  label: string;
  asset_id: string | null;
  condition: AssetCondition | null;
  note: string;
  photos: string[];
  damage_centavos: number;
  move_in_condition: AssetCondition | null;
  move_in_item_id: string | null;
  sort_order: number;
};

export type DepositTransactionRow = Timestamps & {
  id: string;
  lease_id: string;
  type: "received" | "deduction" | "refund";
  amount_centavos: number;
  reason: string;
  inspection_item_id: string | null;
  charge_id: string | null;
  payment_id: string | null;
  method: "cash" | "bank" | "ewallet" | null;
  reference: string;
  created_by: string | null;
};

export type TicketStatus = "open" | "in_progress" | "resolved" | "cancelled";

/** Without the cost: nobody reads that column from the table (0022). Office staff call ticket_costs(). */
export type MaintenanceTicketRow = Timestamps & {
  id: string;
  number: number;
  property_id: string;
  unit_id: string | null;
  bed_id: string | null;
  asset_id: string | null;
  lease_id: string | null;
  reported_by: string | null;
  title: string;
  description: string;
  status: TicketStatus;
  is_blocking: boolean;
  resolution_note: string;
  photos: string[];
  started_at: string | null;
  started_by: string | null;
  closed_at: string | null;
  closed_by: string | null;
};

/** A tenant's own ticket: no cost. */
export type MyTicket = Pick<MaintenanceTicketRow, "id" | "number" | "lease_id" | "unit_id" | "bed_id" | "title" | "description" | "status" | "resolution_note" | "photos" | "created_at" | "closed_at">;

export type ExpenseCategory = "repairs" | "utilities" | "payroll" | "taxes" | "insurance" | "supplies" | "other";

export type ExpenseRow = Timestamps & {
  id: string;
  expense_date: string;
  property_id: string | null;
  category: ExpenseCategory;
  amount_centavos: number;
  description: string;
  receipt_path: string | null;
  ticket_id: string | null;
  status: "active" | "void";
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string;
  created_by: string | null;
};

export type EmployeeRow = Timestamps & {
  id: string;
  employee_no: string;
  full_name: string;
  position: string;
  property_id: string | null;
  supervisor_id: string | null;
  profile_id: string | null;
  hired_on: string | null;
  ended_on: string | null;
  status: "active" | "inactive";
  created_by: string | null;
  updated_by: string | null;
};

/** What rentals.read_employee_private() answers (rule 55). The table itself is read by nobody. */
export type EmployeePrivate = {
  employee_id: string;
  birth_date: string | null;
  home_address: string;
  mobile: string;
  personal_email: string;
  emergency_contact: string;
  sss_no: string;
  philhealth_no: string;
  pagibig_no: string;
  tin: string;
  bank_name: string;
  bank_account_name: string;
  bank_account_no: string;
  updated_at: string | null;
};

export type PayType = "monthly" | "daily" | "hourly";

export type CompensationRow = Timestamps & {
  id: string;
  employee_id: string;
  effective_date: string;
  pay_type: PayType;
  rate_centavos: number;
  note: string;
  created_by: string | null;
};

export type EmployeeDocumentKind = "contract" | "id" | "certificate" | "memo" | "other";

export type EmployeeDocumentRow = Timestamps & {
  id: string;
  employee_id: string;
  title: string;
  kind: EmployeeDocumentKind;
  file_path: string;
  shared_with_employee: boolean;
  uploaded_by: string | null;
};

/** What rentals.my_employee_record() answers: the caller's own record, with the names they cannot read elsewhere. */
export type MyEmployeeRecord = {
  id: string;
  employee_no: string;
  full_name: string;
  position: string;
  property: string | null;
  supervisor: string | null;
  hired_on: string | null;
  status: "active" | "inactive";
};
export type HrSettingRow = Timestamps & { id: string; key: string; value: Json; created_by: string | null; updated_by: string | null };

export type ShiftRow = Timestamps & {
  id: string;
  name: string;
  start_time: string;
  end_time: string;
  break_minutes: number;
  active: boolean;
  created_by: string | null;
  updated_by: string | null;
};

export type ScheduleRow = Timestamps & {
  id: string;
  employee_id: string;
  work_date: string;
  shift_id: string;
  start_time: string;
  end_time: string;
  break_minutes: number;
  created_by: string | null;
};

export type HolidayKind = "regular" | "special";
export type HolidayRow = Timestamps & { id: string; holiday_date: string; name: string; kind: HolidayKind; created_by: string | null };

export type AttendanceRow = Timestamps & {
  id: string;
  employee_id: string;
  work_date: string;
  clock_in: string | null;
  clock_out: string | null;
  clock_in_lat: number | null;
  clock_in_lng: number | null;
  clock_out_lat: number | null;
  clock_out_lng: number | null;
  effective_in: string;
  effective_out: string | null;
  correction_id: string | null;
};

export type RequestStatus = "pending" | "approved" | "declined";

type HrRequest = Timestamps & {
  id: string;
  employee_id: string;
  work_date: string;
  reason: string;
  status: RequestStatus;
  requested_by: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string;
};

export type AttendanceCorrectionRow = HrRequest & { requested_in: string; requested_out: string };
export type OvertimeRequestRow = HrRequest & { minutes: number };

export type OvertimeKind = "ordinary" | "rest_day" | "regular_holiday" | "special_holiday";

/** One day of rentals.attendance_summary(): computed from the schedule and the attendance (rule 61). */
export type AttendanceDay = {
  work_date: string;
  scheduled: boolean;
  shift_start: string | null;
  shift_end: string | null;
  scheduled_minutes: number;
  time_in: string | null;
  time_out: string | null;
  complete: boolean;
  regular_minutes: number;
  late_minutes: number;
  undertime_minutes: number;
  absent: boolean;
  extra_minutes: number;
  approved_overtime_minutes: number;
  overtime_minutes: number;
  overtime_kind: OvertimeKind;
  holiday_kind: HolidayKind | null;
  on_leave: boolean;
  leave_paid: boolean | null;
};

/** What rentals.clock_state() answers for /staff. */
export type ClockState = {
  employee_id: string;
  active: boolean;
  record_location: boolean;
  open: { id: string; work_date: string; time_in: string } | null;
  today: { time_in: string; time_out: string | null } | null;
  schedule: { shift: string; start_time: string; end_time: string; break_minutes: number } | null;
};
export type LeaveTypeRow = Timestamps & { id: string; name: string; yearly_allowance_days: number; is_paid: boolean; carries_over: boolean; active: boolean };
export type LeaveStatus = RequestStatus | "cancelled";
export type LeaveRequestRow = Timestamps & {
  id: string;
  employee_id: string;
  leave_type_id: string;
  start_date: string;
  end_date: string;
  /** The scheduled dates inside the range when the request was filed. */
  leave_dates: string[];
  reason: string;
  status: LeaveStatus;
  requested_by: string | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string;
};
export type LeaveLedgerRow = Timestamps & {
  id: string;
  employee_id: string;
  leave_type_id: string;
  year: number;
  kind: "grant" | "use" | "reversal" | "carry_over";
  days: number;
  source: "yearly" | "manual" | "request";
  leave_request_id: string | null;
  note: string;
  created_by: string | null;
};
export type LeaveBalanceRow = Timestamps & { id: string; employee_id: string; leave_type_id: string; year: number; balance_days: number };
export type PayPeriodRow = Timestamps & { id: string; start_date: string; end_date: string; status: "open" | "review" | "locked"; locked_at: string | null; locked_by: string | null; created_by: string | null };
export type PayrollAdjustmentRow = Timestamps & { id: string; pay_period_id: string; employee_id: string; for_date: string; item: string; amount: number; note: string; created_by: string | null };
/** The figures of one employee in one period (rule 68). Durations are whole minutes. No pay. */
export type PeriodFigures = {
  employee_no: string;
  full_name: string;
  days_worked: number;
  regular_minutes: number;
  late_minutes: number;
  undertime_minutes: number;
  absences: number;
  overtime_ordinary_minutes: number;
  overtime_rest_day_minutes: number;
  overtime_regular_holiday_minutes: number;
  overtime_special_holiday_minutes: number;
  paid_leave_days: number;
  unpaid_leave_days: number;
  regular_holiday_minutes: number;
  special_holiday_minutes: number;
};
export type PayrollAdjustmentNote = { for_date: string; item: string; amount: number; note: string };
export type PayrollPay = { pay_type: PayType | null; rate_centavos: number | null; compensation_effective_date: string | null; adjustments: PayrollAdjustmentNote[] };
export type PayrollInputRow = Timestamps & PeriodFigures & PayrollPay & { id: string; pay_period_id: string; employee_id: string; compensation_id: string | null };
export type PayrollExportRow = PeriodFigures & PayrollPay & { start_date: string; end_date: string };
export type PayPeriodBlockers = { not_over: boolean; corrections: number; overtime: number; leave: number; clocked_in: number };
/*HR-TYPES*/

/** What rentals.operations_dashboard() answers. The money figures are absent for a caretaker. */
export type OperationsDashboard = {
  today: string;
  week_end: string;
  money: boolean;
  places: Record<string, number>;
  arrivals: { day: string; property: string; place: string; kind: "lease" | "hold" }[];
  arrivals_count: number;
  move_outs: { day: string; property: string; place: string }[];
  move_outs_count: number;
  open_tickets: number;
  blocking_tickets: number;
  expiring_leases: number;
  expiring_holds: number;
  due_this_week_count?: number;
  due_this_week_centavos?: number;
  overdue_count?: number;
  overdue_centavos?: number;
  proofs_to_review?: number;
};

type ReportRow = Record<string, string | number | null>;

export type OccupancyDailyRow = Timestamps & { id: string; day: string; unit_id: string | null; bed_id: string | null; property_id: string; status: InventoryStatus };
export type KpiDefinitionRow = Timestamps & {
  id: string;
  key: string;
  name: string;
  category: "occupancy" | "revenue" | "expenses" | "leads" | "maintenance" | "hr";
  unit: "percent" | "days" | "centavos" | "count" | "hours";
  direction: "up" | "down";
  timing: "period" | "as_of";
  audience: "money" | "money_payroll" | "hr" | "payroll";
  formula: string;
  sort_order: number;
};
export type KpiSettingRow = Timestamps & { id: string; key: string; value: Json; created_by: string | null; updated_by: string | null };
export type SignInAttemptRow = Timestamps & { id: string; kind: "email" | "address"; key_hash: string };
export type KpiAlertRow = Timestamps & { id: string; kpi_key: string; period_start: string; measured_from: string; measured_to: string; side: "below" | "above"; level: number; value: number };
export type ChartAnnotationRow = Timestamps & { id: string; note_date: string; note: string; property_id: string | null; created_by: string | null };
export type KpiTargetRow = Timestamps & { id: string; kpi_key: string; property_id: string | null; effective_month: string; value: number | null; note: string; created_by: string | null };
type ReportPeriodArgs = { p_from: string; p_to: string; p_property_id?: string | null };
type ReportArgs = { p_property_id?: string | null };

type InquiryArgs = { p_listing_id: string; p_name: string; p_mobile: string; p_email: string; p_message: string; p_consent: boolean };

export type Database = {
  rentals: {
    Tables: {
      profiles: {
        Row: ProfileRow;
        Insert: never;
        Update: { full_name?: string; mobile?: string };
        Relationships: [];
      };
      audit_log: {
        Row: AuditLogRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      settings: {
        Row: SettingRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      notifications: {
        Row: NotificationRow;
        Insert: never;
        Update: { read_at?: string | null };
        Relationships: [];
      };
      properties: {
        Row: PropertyRow;
        Insert: PropertyWrite & { name: string };
        Update: PropertyWrite;
        Relationships: [];
      };
      owners: {
        Row: OwnerRow;
        Insert: { name: string; contact?: string; notes?: string };
        Update: { name?: string; contact?: string; notes?: string };
        Relationships: [];
      };
      units: {
        Row: UnitRow;
        Insert: UnitWrite & { property_id: string; code: string; name: string; type: UnitType };
        Update: UnitWrite & { published?: boolean };
        Relationships: [];
      };
      beds: {
        Row: BedRow;
        Insert: BedWrite & { unit_id: string; code: string; label: string };
        Update: BedWrite & { published?: boolean };
        Relationships: [];
      };
      status_log: {
        Row: StatusLogRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      favorites: {
        Row: FavoriteRow;
        Insert: { unit_id?: string | null; bed_id?: string | null };
        Update: never;
        Relationships: [];
      };
      unit_media: {
        Row: UnitMediaRow;
        Insert: { unit_id?: string | null; bed_id?: string | null; path: string; thumb_path?: string | null; caption?: string; sort_order?: number; is_cover?: boolean };
        Update: { caption?: string; sort_order?: number; is_cover?: boolean };
        Relationships: [];
      };
      property_staff: {
        Row: PropertyStaffRow;
        Insert: { property_id: string; profile_id: string };
        Update: never;
        Relationships: [];
      };
      applications: { Row: ApplicationRow; Insert: never; Update: never; Relationships: [] };
      reservations: { Row: ReservationRow; Insert: never; Update: never; Relationships: [] };
      booking_events: { Row: BookingEventRow; Insert: never; Update: never; Relationships: [] };
      cancellation_policies: { Row: CancellationPolicyRow; Insert: never; Update: never; Relationships: [] };
      tenants: { Row: TenantRow; Insert: never; Update: never; Relationships: [] };
      leases: { Row: LeaseRow; Insert: never; Update: never; Relationships: [] };
      charges: { Row: ChargeRow; Insert: never; Update: never; Relationships: [] };
      lease_requests: { Row: LeaseRequestRow; Insert: never; Update: never; Relationships: [] };
      payments: { Row: PaymentRow; Insert: never; Update: never; Relationships: [] };
      payment_allocations: { Row: PaymentAllocationRow; Insert: never; Update: never; Relationships: [] };
      receipts: { Row: ReceiptRow; Insert: never; Update: never; Relationships: [] };
      ledger_entries: { Row: LedgerEntryRow; Insert: never; Update: never; Relationships: [] };
      orders: { Row: OrderRow; Insert: never; Update: never; Relationships: [] };
      order_items: { Row: OrderItemRow; Insert: never; Update: never; Relationships: [] };
      refunds: { Row: RefundRow; Insert: never; Update: never; Relationships: [] };
      webhook_events: { Row: WebhookEventRow; Insert: never; Update: never; Relationships: [] };
      inquiries: {
        Row: InquiryRow;
        Insert: InquiryWrite & { name: string };
        Update: InquiryWrite & { lost_reason?: string };
        Relationships: [];
      };
      viewing_slots: {
        Row: ViewingSlotRow;
        Insert: { property_id: string; starts_at: string; ends_at: string; capacity?: number; staff_id?: string | null };
        Update: { starts_at?: string; ends_at?: string; capacity?: number; staff_id?: string | null };
        Relationships: [];
      };
      viewings: {
        Row: ViewingRow;
        Insert: { inquiry_id: string; slot_id: string; note?: string };
        Update: { status?: ViewingRow["status"]; note?: string };
        Relationships: [];
      };
      assets: {
        Row: AssetRow;
        Insert: {
          unit_id?: string | null;
          bed_id?: string | null;
          name: string;
          category?: string;
          serial?: string;
          condition?: AssetCondition;
          purchase_date?: string | null;
          purchase_cost_centavos?: number | null;
          notes?: string;
        };
        Update: { name?: string; category?: string; serial?: string; purchase_date?: string | null; purchase_cost_centavos?: number | null; notes?: string; active?: boolean };
        Relationships: [];
      };
      asset_condition_log: { Row: AssetConditionLogRow; Insert: never; Update: never; Relationships: [] };
      key_log: { Row: KeyLogRow; Insert: never; Update: never; Relationships: [] };
      meter_readings: { Row: MeterReadingRow; Insert: never; Update: never; Relationships: [] };
      inspections: { Row: InspectionRow; Insert: never; Update: never; Relationships: [] };
      inspection_items: { Row: InspectionItemRow; Insert: never; Update: never; Relationships: [] };
      deposit_transactions: { Row: DepositTransactionRow; Insert: never; Update: never; Relationships: [] };
      maintenance_tickets: { Row: MaintenanceTicketRow; Insert: never; Update: never; Relationships: [] };
      expenses: { Row: ExpenseRow; Insert: never; Update: never; Relationships: [] };
      employees: { Row: EmployeeRow; Insert: never; Update: never; Relationships: [] };
      compensation: { Row: CompensationRow; Insert: never; Update: never; Relationships: [] };
      employee_documents: { Row: EmployeeDocumentRow; Insert: never; Update: never; Relationships: [] };
      hr_settings: { Row: HrSettingRow; Insert: never; Update: never; Relationships: [] };
      shifts: { Row: ShiftRow; Insert: never; Update: never; Relationships: [] };
      schedules: { Row: ScheduleRow; Insert: never; Update: never; Relationships: [] };
      holidays: { Row: HolidayRow; Insert: never; Update: never; Relationships: [] };
      attendance: { Row: AttendanceRow; Insert: never; Update: never; Relationships: [] };
      attendance_corrections: { Row: AttendanceCorrectionRow; Insert: never; Update: never; Relationships: [] };
      overtime_requests: { Row: OvertimeRequestRow; Insert: never; Update: never; Relationships: [] };
      leave_types: { Row: LeaveTypeRow; Insert: never; Update: never; Relationships: [] };
      leave_requests: { Row: LeaveRequestRow; Insert: never; Update: never; Relationships: [] };
      leave_ledger: { Row: LeaveLedgerRow; Insert: never; Update: never; Relationships: [] };
      leave_balances: { Row: LeaveBalanceRow; Insert: never; Update: never; Relationships: [] };
      pay_periods: { Row: PayPeriodRow; Insert: never; Update: never; Relationships: [] };
      payroll_adjustments: { Row: PayrollAdjustmentRow; Insert: never; Update: never; Relationships: [] };
      payroll_inputs: { Row: PayrollInputRow; Insert: never; Update: never; Relationships: [] };
      /*HR-TABLES*/
      occupancy_daily: { Row: OccupancyDailyRow; Insert: never; Update: never; Relationships: [] };
      kpi_definitions: { Row: KpiDefinitionRow; Insert: never; Update: never; Relationships: [] };
      kpi_targets: { Row: KpiTargetRow; Insert: never; Update: never; Relationships: [] };
      kpi_settings: { Row: KpiSettingRow; Insert: never; Update: never; Relationships: [] };
      kpi_alerts: { Row: KpiAlertRow; Insert: never; Update: never; Relationships: [] };
      sign_in_attempts: { Row: SignInAttemptRow; Insert: never; Update: never; Relationships: [] };
      chart_annotations: { Row: ChartAnnotationRow; Insert: never; Update: never; Relationships: [] };
      /*KPI-TABLES*/
    };
    Views: {
      listings: { Row: ListingRow; Relationships: [] };
      listing_areas: { Row: ListingAreaRow; Relationships: [] };
    };
    Functions: {
      admin_set_role: {
        Args: { p_user_id: string; p_role: Role; p_hr_role: HrRole };
        Returns: Json;
      };
      set_settings: { Args: { p_values: Json }; Returns: number };
      is_assigned_to: { Args: { p_property_id: string }; Returns: boolean };
      ensure_profile: { Args: Record<never, never>; Returns: undefined };
      delete_property: { Args: { p_property_id: string }; Returns: undefined };
      search_listings: {
        Args: {
          p_area_slug?: string | null;
          p_category?: string | null;
          p_min_centavos?: number | null;
          p_max_centavos?: number | null;
          p_move_in?: string | null;
        };
        Returns: ListingRow[];
      };
      move_in_cost: { Args: { p_unit_id: string | null; p_bed_id: string | null }; Returns: MoveInCost | null };
      set_status: {
        Args: { p_unit_id: string | null; p_bed_id: string | null; p_status: string; p_reason: string };
        Returns: string;
      };
      submit_inquiry: { Args: InquiryArgs; Returns: string };
      book_viewing: { Args: InquiryArgs & { p_slot_id: string }; Returns: string };
      save_lease_terms: {
        Args: {
          p_lease_id: string;
          p_start_date: string;
          p_end_date: string;
          p_monthly_rent_centavos: number;
          p_due_day: number;
          p_deposit_centavos: number;
          p_advance_centavos: number;
        };
        Returns: undefined;
      };
      set_lease_contract: { Args: { p_lease_id: string; p_path: string }; Returns: undefined };
      save_tenant: { Args: { p_tenant_id: string; p_legal_name: string; p_mobile: string; p_emergency_contact: string; p_notes: string }; Returns: undefined };
      my_tenant_id: { Args: Record<string, never>; Returns: string | null };
      is_own_payment: { Args: { p_payment_id: string }; Returns: boolean };
      activate_lease: { Args: { p_lease_id: string }; Returns: undefined };
      cancel_lease: { Args: { p_lease_id: string; p_reason: string }; Returns: undefined };
      record_notice: { Args: { p_lease_id: string; p_notice_date: string | null; p_end_date: string }; Returns: undefined };
      end_lease: { Args: { p_lease_id: string; p_reason: string }; Returns: undefined };
      request_lease_change: { Args: { p_lease_id: string; p_type: string; p_date: string; p_reason: string }; Returns: string };
      decide_lease_request: { Args: { p_request_id: string; p_approve: boolean; p_note: string }; Returns: undefined };
      rent_schedule: {
        Args: { p_start: string; p_end: string; p_rent_centavos: number; p_due_day: number };
        Returns: { period_start: string; period_end: string; amount_centavos: number; due_date: string }[];
      };
      record_payment: {
        Args: {
          p_lease_id: string;
          p_amount_centavos: number;
          p_method: string;
          p_paid_on: string | null;
          p_reference: string;
          p_note: string;
          p_charge_ids: string[] | null;
        };
        Returns: string;
      };
      create_charges_order: { Args: { p_charge_ids: string[] }; Returns: string };
      cancel_order: { Args: { p_order_id: string }; Returns: undefined };
      expire_stale: { Args: Record<never, never>; Returns: undefined };
      start_booking: {
        Args: {
          p_listing_id: string;
          p_move_in: string | null;
          p_stay_months: number | null;
          p_occupants: number | null;
          p_employer: string;
          p_id_path: string | null;
          p_consent: boolean;
          p_expected_fee_centavos: number;
        };
        Returns: string;
      };
      reservation_refund_preview: { Args: { p_reservation_id: string }; Returns: RefundPreview };
      save_cancellation_policy: { Args: { p_id: string | null; p_name: string; p_tiers: Json; p_active: boolean }; Returns: string };
      check_in_lookup: { Args: { p_code: string }; Returns: CheckInLookup };
      check_in: { Args: { p_code: string }; Returns: Json };
      request_refund: {
        Args: { p_payment_id: string; p_amount_centavos: number; p_reason: string; p_channel: string; p_reference: string };
        Returns: string;
      };
      resolve_refund: { Args: { p_refund_id: string; p_succeeded: boolean; p_note: string }; Returns: undefined };
      submit_payment_proof: {
        Args: {
          p_lease_id: string;
          p_amount_centavos: number;
          p_method: string;
          p_paid_on: string;
          p_reference: string;
          p_proof_path: string;
          p_charge_ids: string[] | null;
        };
        Returns: string;
      };
      approve_payment_proof: { Args: { p_payment_id: string }; Returns: undefined };
      reject_payment_proof: { Args: { p_payment_id: string; p_reason: string }; Returns: undefined };
      apply_payment_credit: { Args: { p_payment_id: string; p_charge_id: string | null }; Returns: number };
      void_charge: { Args: { p_charge_id: string; p_reason: string }; Returns: undefined };
      place_title: { Args: { p_unit_id: string | null; p_bed_id: string | null }; Returns: string | null };
      submit_application: {
        Args: {
          p_listing_id: string;
          p_move_in: string;
          p_stay_months: number | null;
          p_occupants: number;
          p_employer: string;
          p_id_path: string | null;
          p_consent: boolean;
        };
        Returns: string;
      };
      attach_application_id: { Args: { p_application_id: string; p_id_path: string }; Returns: undefined };
      withdraw_application: { Args: { p_application_id: string }; Returns: undefined };
      start_application_review: { Args: { p_application_id: string }; Returns: undefined };
      approve_application: { Args: { p_application_id: string; p_note: string }; Returns: undefined };
      decline_application: { Args: { p_application_id: string; p_reason: string }; Returns: undefined };
      place_hold: { Args: { p_application_id: string; p_days: number | null; p_note: string }; Returns: string };
      end_reservation: { Args: { p_reservation_id: string; p_status: "cancelled" | "declined"; p_reason: string }; Returns: undefined };
      open_viewing_slots: { Args: { p_listing_id: string }; Returns: OpenViewingSlot[] };
      record_key: {
        Args: { p_unit_id: string | null; p_bed_id: string | null; p_label: string; p_action: KeyAction; p_to_whom: string; p_to_tenant: boolean; p_note: string };
        Returns: string;
      };
      record_meter_reading: {
        Args: { p_unit_id: string; p_meter_type: MeterType; p_reading: number; p_read_date: string | null; p_photo_path: string | null; p_new_meter: boolean; p_note: string };
        Returns: string;
      };
      delete_meter_reading: { Args: { p_reading_id: string }; Returns: undefined };
      charge_meter_reading: { Args: { p_reading_id: string }; Returns: string };
      open_move_in: { Args: { p_lease_id: string }; Returns: string };
      start_move_out: { Args: { p_lease_id: string }; Returns: string };
      add_inspection_item: { Args: { p_inspection_id: string; p_label: string }; Returns: string };
      remove_inspection_item: { Args: { p_item_id: string }; Returns: undefined };
      save_inspection_item: { Args: { p_item_id: string; p_condition: AssetCondition | null; p_note: string; p_photos: string[] }; Returns: undefined };
      set_item_damage: { Args: { p_item_id: string; p_amount_centavos: number }; Returns: undefined };
      complete_inspection: { Args: { p_inspection_id: string }; Returns: DepositSummary };
      acknowledge_inspection: { Args: { p_inspection_id: string }; Returns: undefined };
      refund_deposit: { Args: { p_lease_id: string; p_amount_centavos: number; p_method: string; p_reference: string; p_note: string }; Returns: string };
      open_ticket: {
        Args: {
          p_unit_id: string | null;
          p_bed_id: string | null;
          p_title: string;
          p_description: string;
          p_blocking: boolean;
          p_asset_id: string | null;
          p_asset_condition: AssetCondition | null;
          p_photos: string[] | null;
        };
        Returns: string;
      };
      open_my_ticket: { Args: { p_lease_id: string; p_title: string; p_description: string; p_photos: string[] | null }; Returns: string };
      start_ticket: { Args: { p_ticket_id: string }; Returns: undefined };
      set_ticket_blocking: { Args: { p_ticket_id: string; p_blocking: boolean }; Returns: undefined };
      add_ticket_photos: { Args: { p_ticket_id: string; p_photos: string[] }; Returns: undefined };
      resolve_ticket: { Args: { p_ticket_id: string; p_note: string; p_cost_centavos: number | null; p_asset_condition: AssetCondition | null }; Returns: undefined };
      cancel_ticket: { Args: { p_ticket_id: string; p_reason: string }; Returns: undefined };
      cancel_my_ticket: { Args: { p_ticket_id: string }; Returns: undefined };
      set_ticket_cost: { Args: { p_ticket_id: string; p_cost_centavos: number }; Returns: undefined };
      my_tickets: { Args: Record<never, never>; Returns: MyTicket[] };
      ticket_costs: { Args: { p_ticket_ids: string[] | null }; Returns: { ticket_id: string; cost_centavos: number }[] };
      record_expense: {
        Args: { p_expense_date: string; p_property_id: string | null; p_category: string; p_amount_centavos: number; p_description: string; p_receipt_path: string | null };
        Returns: string;
      };
      edit_expense: { Args: { p_expense_id: string; p_description: string; p_receipt_path: string | null }; Returns: undefined };
      void_expense: { Args: { p_expense_id: string; p_reason: string }; Returns: undefined };
      report_rent_roll: { Args: ReportArgs; Returns: ReportRow[] };
      report_collections: { Args: ReportPeriodArgs; Returns: ReportRow[] };
      report_arrears: { Args: ReportArgs; Returns: ReportRow[] };
      report_deposit_liability: { Args: ReportArgs; Returns: ReportRow[] };
      report_occupancy: { Args: ReportArgs; Returns: ReportRow[] };
      report_occupancy_period: { Args: ReportPeriodArgs; Returns: ReportRow[] };
      report_collections_detail: { Args: ReportPeriodArgs; Returns: ReportRow[] };
      kpi_values: { Args: { p_requests: Json; p_property_id?: string | null }; Returns: Json };
      set_kpi_target: { Args: { p_key: string; p_property_id: string | null; p_effective_month: string; p_value: number | null; p_note: string }; Returns: string };
      set_kpi_weekly_summary: { Args: { p_on: boolean }; Returns: undefined };
      set_kpi_alert_level: { Args: { p_key: string; p_below: number | null; p_above: number | null }; Returns: undefined };
      add_chart_annotation: { Args: { p_note_date: string; p_note: string; p_property_id: string | null }; Returns: string };
      remove_chart_annotation: { Args: { p_annotation_id: string }; Returns: undefined };
      /*KPI-FUNCTIONS*/
      report_expenses: { Args: ReportPeriodArgs; Returns: ReportRow[] };
      operations_dashboard: { Args: Record<never, never>; Returns: OperationsDashboard };
      my_employee_id: { Args: Record<never, never>; Returns: string | null };
      my_employee_record: { Args: Record<never, never>; Returns: MyEmployeeRecord | null };
      hr_properties: { Args: Record<never, never>; Returns: { id: string; name: string }[] };
      save_employee: {
        Args: {
          p_employee_id: string | null;
          p_employee_no: string;
          p_full_name: string;
          p_position: string;
          p_property_id: string | null;
          p_supervisor_id: string | null;
          p_hired_on: string | null;
          p_ended_on: string | null;
          p_status: string;
        };
        Returns: string;
      };
      link_employee_login: { Args: { p_employee_id: string; p_email: string }; Returns: undefined };
      unlink_employee_login: { Args: { p_employee_id: string }; Returns: undefined };
      employee_login_email: { Args: { p_employee_id: string }; Returns: string | null };
      read_employee_private: { Args: { p_employee_id: string }; Returns: EmployeePrivate };
      save_employee_private: { Args: { p_employee_id: string; p_values: Json }; Returns: number };
      add_compensation: { Args: { p_employee_id: string; p_effective_date: string; p_pay_type: string; p_rate_centavos: number; p_note: string }; Returns: string };
      add_employee_document: { Args: { p_employee_id: string; p_title: string; p_kind: string; p_file_path: string; p_shared: boolean }; Returns: string };
      remove_employee_document: { Args: { p_document_id: string }; Returns: string };
      set_hr_settings: { Args: { p_values: Json }; Returns: number };
      save_shift: { Args: { p_shift_id: string | null; p_name: string; p_start: string; p_end: string; p_break_minutes: number; p_active: boolean }; Returns: string };
      set_schedule: { Args: { p_employee_id: string; p_from: string; p_to: string; p_shift_id: string; p_weekdays: number[] | null }; Returns: number };
      clear_schedule: { Args: { p_employee_id: string; p_from: string; p_to: string }; Returns: number };
      save_holiday: { Args: { p_date: string; p_name: string; p_kind: string }; Returns: string };
      remove_holiday: { Args: { p_date: string }; Returns: undefined };
      clock_in: { Args: { p_lat: number | null; p_lng: number | null }; Returns: string };
      clock_out: { Args: { p_lat: number | null; p_lng: number | null }; Returns: string };
      clock_state: { Args: Record<never, never>; Returns: ClockState | null };
      request_correction: { Args: { p_work_date: string; p_time_in: string; p_time_out: string; p_reason: string; p_employee_id: string | null }; Returns: string };
      decide_correction: { Args: { p_correction_id: string; p_approve: boolean; p_note: string }; Returns: undefined };
      request_overtime: { Args: { p_work_date: string; p_minutes: number; p_reason: string; p_employee_id: string | null }; Returns: string };
      decide_overtime: { Args: { p_request_id: string; p_approve: boolean; p_note: string }; Returns: undefined };
      attendance_summary: { Args: { p_employee_id: string; p_from: string; p_to: string }; Returns: AttendanceDay[] };
      save_leave_type: { Args: { p_id: string | null; p_name: string; p_yearly_allowance_days: number; p_is_paid: boolean; p_carries_over: boolean; p_active: boolean }; Returns: string };
      open_leave_year: { Args: { p_year: number }; Returns: number };
      adjust_leave: { Args: { p_employee_id: string; p_leave_type_id: string; p_year: number; p_days: number; p_note: string }; Returns: string };
      request_leave: { Args: { p_leave_type_id: string; p_start: string; p_end: string; p_reason: string; p_employee_id: string | null }; Returns: string };
      decide_leave: { Args: { p_request_id: string; p_approve: boolean; p_note: string }; Returns: undefined };
      cancel_leave: { Args: { p_request_id: string; p_note: string }; Returns: undefined };
      save_pay_period: { Args: { p_start: string; p_end: string }; Returns: string };
      delete_pay_period: { Args: { p_period_id: string }; Returns: undefined };
      set_pay_period_status: { Args: { p_period_id: string; p_status: "open" | "review" }; Returns: undefined };
      pay_period_blockers: { Args: { p_period_id: string }; Returns: PayPeriodBlockers };
      pay_period_preview: { Args: { p_period_id: string }; Returns: (PeriodFigures & { employee_id: string })[] };
      lock_pay_period: { Args: { p_period_id: string }; Returns: number };
      payroll_export: { Args: { p_period_id: string }; Returns: PayrollExportRow[] };
      add_payroll_adjustment: { Args: { p_employee_id: string; p_for_date: string; p_item: string; p_amount: number; p_note: string }; Returns: string };
      remove_payroll_adjustment: { Args: { p_adjustment_id: string }; Returns: undefined };
      /*HR-FUNCTIONS*/
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};
