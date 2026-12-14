import { one, query } from "@/lib/db";
import {
  BLOCKING_STATUSES,
  type Booking,
  type BookingRow,
  type BookingSource,
  type BookingStatus,
  type PackageKind,
} from "@/lib/types";

type Row = Record<string, unknown>;
const str = (v: unknown) => (v == null ? null : String(v));

function toBooking(r: Row): BookingRow {
  return {
    id: Number(r.id),
    code: String(r.code),
    package_id: Number(r.package_id),
    kind: r.kind as PackageKind,
    occasion: String(r.occasion),
    guest_name: String(r.guest_name),
    mobile: String(r.mobile),
    email: str(r.email),
    pax: Number(r.pax),
    requests: String(r.requests),
    start_at: String(r.start_at),
    end_at: String(r.end_at),
    units: Number(r.units),
    subtotal: Number(r.subtotal),
    extra_pax_total: Number(r.extra_pax_total),
    total: Number(r.total),
    price_override_note: str(r.price_override_note),
    deposit_due: Number(r.deposit_due),
    status: r.status as BookingStatus,
    status_reason: str(r.status_reason),
    source: r.source as BookingSource,
    created_at: String(r.created_at),
    decided_at: str(r.decided_at),
    package_name: String(r.package_name ?? ""),
    paid: Number(r.paid ?? 0),
  };
}

const SELECT = `
  SELECT b.*, p.name AS package_name,
         (SELECT COALESCE(SUM(amount), 0)::int FROM payments WHERE booking_id = b.id) AS paid
  FROM bookings b LEFT JOIN packages p ON p.id = b.package_id`;

const BLOCKING_SQL = BLOCKING_STATUSES.map((s) => `'${s}'`).join(", ");

export interface BookingFilter {
  status?: BookingStatus;
  kind?: PackageKind;
  /** Bookings whose window touches [from, to) — Manila date-times or dates. */
  from?: string;
  to?: string;
  search?: string;
}

export async function listBookings(f: BookingFilter = {}): Promise<BookingRow[]> {
  const where: string[] = [];
  const args: string[] = [];
  if (f.status) {
    where.push("b.status = ?");
    args.push(f.status);
  }
  if (f.kind) {
    where.push("b.kind = ?");
    args.push(f.kind);
  }
  if (f.from) {
    where.push("b.end_at >= ?");
    args.push(f.from);
  }
  if (f.to) {
    where.push("b.start_at < ?");
    args.push(f.to);
  }
  if (f.search) {
    where.push("(b.code ILIKE ? OR b.guest_name ILIKE ? OR b.mobile ILIKE ?)");
    const q = `%${f.search}%`;
    args.push(q, q, q);
  }
  const sql = `${SELECT} ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY b.start_at, b.id`;
  return (await query(sql, args)).map(toBooking);
}

export async function getBooking(id: number): Promise<BookingRow | null> {
  const r = await one(`${SELECT} WHERE b.id = ?`, [id]);
  return r ? toBooking(r) : null;
}

export async function getBookingByCode(code: string): Promise<BookingRow | null> {
  const r = await one(`${SELECT} WHERE b.code = ?`, [code]);
  return r ? toBooking(r) : null;
}

/** Every booking that holds the venue (confirmed / ongoing / completed) and ends after `from`. */
export async function listBlockingBookings(opts: { from?: string; excludeId?: number } = {}): Promise<BookingRow[]> {
  const rows = await query(
    `${SELECT} WHERE b.status IN (${BLOCKING_SQL}) AND b.end_at >= ? AND b.id != ? ORDER BY b.start_at`,
    [opts.from ?? "0000", opts.excludeId ?? -1],
  );
  return rows.map(toBooking);
}

/** Pending bookings whose window touches [startAt, endAt), other than `excludeId`. */
export async function listPendingTouching(startAt: string, endAt: string, excludeId: number): Promise<BookingRow[]> {
  const rows = await query(
    `${SELECT} WHERE b.status = 'pending' AND b.start_at < ? AND b.end_at > ? AND b.id != ? ORDER BY b.created_at`,
    [endAt, startAt, excludeId],
  );
  return rows.map(toBooking);
}

/** Next free booking code for a month prefix such as "VW-2612-". */
export async function nextBookingCode(prefix: string): Promise<string> {
  const r = await one<{ code: string | null }>("SELECT MAX(code) AS code FROM bookings WHERE code LIKE ?", [
    `${prefix}%`,
  ]);
  const last = r?.code ? Number(r.code.slice(prefix.length)) : 0;
  return `${prefix}${String(last + 1).padStart(4, "0")}`;
}

export async function insertBooking(b: Omit<Booking, "id">): Promise<number> {
  const r = await one(
    `INSERT INTO bookings (code, package_id, kind, occasion, guest_name, mobile, email, pax, requests,
         start_at, end_at, units, subtotal, extra_pax_total, total, price_override_note, deposit_due,
         status, status_reason, source, created_at, decided_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
    [
      b.code, b.package_id, b.kind, b.occasion, b.guest_name, b.mobile, b.email, b.pax, b.requests,
      b.start_at, b.end_at, b.units, b.subtotal, b.extra_pax_total, b.total, b.price_override_note,
      b.deposit_due, b.status, b.status_reason, b.source, b.created_at, b.decided_at,
    ],
  );
  return Number(r!.id);
}

export async function setBookingStatus(
  id: number,
  status: BookingStatus,
  reason: string | null,
  decidedAt: string | null,
): Promise<void> {
  await query(
    "UPDATE bookings SET status = ?, status_reason = COALESCE(?, status_reason), decided_at = COALESCE(?, decided_at) WHERE id = ?",
    [status, reason, decidedAt, id],
  );
}
