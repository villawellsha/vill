import { one, query } from "@/lib/db";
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

export async function listPayments(bookingId: number): Promise<Payment[]> {
  const rows = await query("SELECT * FROM payments WHERE booking_id = ? ORDER BY received_at, id", [bookingId]);
  return rows.map(toPayment);
}

export async function insertPayment(p: Omit<Payment, "id">): Promise<number> {
  const r = await one(
    "INSERT INTO payments (booking_id, kind, amount, method, ref, received_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING id",
    [p.booking_id, p.kind, p.amount, p.method, p.ref, p.received_at],
  );
  return Number(r!.id);
}
