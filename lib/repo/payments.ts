import { getDb } from "@/lib/db";
import type { Payment, PaymentKind, PaymentMethod } from "@/lib/types";

type Row = Record<string, unknown>;
const toPayment = (r: Row): Payment => ({
  id: Number(r.id),
  booking_id: Number(r.booking_id),
  kind: r.kind as PaymentKind,
  amount: Number(r.amount),
  method: r.method as PaymentMethod,
  ref: r.ref == null ? null : String(r.ref),
  received_at: String(r.received_at),
});

export function listPayments(bookingId: number): Payment[] {
  const rows = getDb()
    .prepare("SELECT * FROM payments WHERE booking_id = ? ORDER BY received_at, id")
    .all(bookingId) as Row[];
  return rows.map(toPayment);
}

export function insertPayment(p: Omit<Payment, "id">): number {
  const res = getDb()
    .prepare("INSERT INTO payments (booking_id, kind, amount, method, ref, received_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(p.booking_id, p.kind, p.amount, p.method, p.ref, p.received_at);
  return Number(res.lastInsertRowid);
}
