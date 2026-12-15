// Section 4.4: references, paid and balance, overdue, verifying and rejecting.
import { z } from "zod";
import { addMinutes, manilaNow } from "./dates";
import { insertId, RuleError, writeTx, type Db } from "./db-core";
import { nextStatus } from "./status";
import { queueBookingEvent } from "./suite-events";
import type { Booking, Payment, PaymentKind } from "./types";

/** Upper-case, spaces removed. Throws unless it is 8 to 20 letters or digits. */
export function normalizeReference(raw: string): string {
  const reference = String(raw ?? "").replace(/\s+/g, "").toUpperCase();
  if (!/^[A-Z0-9]{8,20}$/.test(reference)) {
    throw new RuleError("Enter the GCash reference number: 8 to 20 letters or digits, as shown on your GCash receipt.");
  }
  return reference;
}

/** The same reference cannot be used on two payments, unless the earlier one was rejected. */
export async function assertReferenceFree(db: Db, reference: string): Promise<void> {
  const used = await db.get<{ id: number }>("select id from payments where reference = $1 and status <> 'rejected' limit 1", [reference]);
  if (used) {
    throw new RuleError("That GCash reference number has already been used for another payment. Please check your receipt and enter the reference for this payment.");
  }
}

export type Money = {
  /** Verified deposit, balance, full and credit payments, minus verified refunds. */
  paid: number;
  /** price_total − paid. */
  balance: number;
  /** Price payments submitted and not yet checked. */
  awaitingPrice: number;
  /** What a guest can still send toward the price: the balance, less what is being checked. */
  balanceToSubmit: number;
  /** Damage deposit collected and not returned. */
  damageHeld: number;
  damageReturned: number;
  /** Damage deposit still to collect. */
  damageDue: number;
  awaitingDamage: number;
  damageToSubmit: number;
  /** The balance and damage deposit are due 24 hours before the start (Manila time). */
  dueAt: string;
};

const PRICE_KINDS: PaymentKind[] = ["deposit", "balance", "full", "credit"];

export function bookingMoney(booking: Pick<Booking, "price_total" | "damage_deposit" | "start_at">, payments: Pick<Payment, "kind" | "amount" | "status">[]): Money {
  const sum = (status: Payment["status"], kinds: PaymentKind[]) =>
    payments.filter((p) => p.status === status && kinds.includes(p.kind)).reduce((total, p) => total + p.amount, 0);
  const paid = sum("verified", PRICE_KINDS) - sum("verified", ["refund"]);
  const balance = booking.price_total - paid;
  const awaitingPrice = sum("submitted", ["deposit", "balance", "full"]);
  const damageCollected = sum("verified", ["damage_deposit"]);
  const damageReturned = sum("verified", ["damage_refund"]);
  const damageDue = Math.max(0, booking.damage_deposit - damageCollected);
  const awaitingDamage = sum("submitted", ["damage_deposit"]);
  return {
    paid,
    balance,
    awaitingPrice,
    balanceToSubmit: Math.max(0, balance - awaitingPrice),
    damageHeld: damageCollected - damageReturned,
    damageReturned,
    damageDue,
    awaitingDamage,
    damageToSubmit: Math.max(0, damageDue - awaitingDamage),
    dueAt: addMinutes(booking.start_at, -24 * 60),
  };
}

/** Overdue: the due time has passed and the balance or the damage deposit is unpaid. */
export function isOverdue(booking: Pick<Booking, "status">, money: Money, now: Date = new Date()): boolean {
  if (booking.status !== "pending" && booking.status !== "confirmed") return false;
  return manilaNow(now) > money.dueAt && (money.balance > 0 || money.damageDue > 0);
}

async function loadBooking(db: Db, bookingId: number): Promise<Booking> {
  const booking = await db.get<Booking>("select * from bookings where id = $1", [bookingId]);
  if (!booking) throw new RuleError("That booking was not found.");
  return booking;
}

export function loadPayments(db: Db, bookingId: number): Promise<Payment[]> {
  return db.all<Payment>("select * from payments where booking_id = $1 order by id", [bookingId]);
}

/** A guest sends the balance or the damage deposit by GCash, for the exact amount still due. */
export async function submitGuestPayment(db: Db, bookingId: number, kind: "balance" | "damage_deposit", rawReference: string, now: Date = new Date()): Promise<number> {
  const reference = normalizeReference(rawReference);
  return writeTx(db, async (t) => {
    const booking = await loadBooking(t, bookingId);
    if (booking.status !== "pending" && booking.status !== "confirmed") {
      throw new RuleError("This booking is no longer active, so it cannot take a payment. Please call us if you need help.");
    }
    const money = bookingMoney(booking, await loadPayments(t, bookingId));
    const amount = kind === "balance" ? money.balanceToSubmit : money.damageToSubmit;
    if (amount <= 0) {
      throw new RuleError(kind === "balance" ? "There is no balance left to pay on this booking." : "The damage deposit for this booking is already covered.");
    }
    await assertReferenceFree(t, reference);
    return insertId(
      t,
      "insert into payments (booking_id, kind, amount, method, reference, status, created_at) values ($1, $2, $3, 'gcash', $4, 'submitted', $5)",
      [bookingId, kind, amount, reference, now.toISOString()],
    );
  });
}

const recordSchema = z.object({
  kind: z.enum(["deposit", "balance", "full", "damage_deposit", "damage_refund", "refund", "credit"], { message: "Choose what the payment is for." }),
  amount: z.number({ message: "Enter the amount in whole pesos." }).int("Enter the amount in whole pesos.").positive("The amount must be more than zero.").max(10_000_000, "That amount is too large."),
  method: z.enum(["gcash", "cash"], { message: "Choose GCash or cash." }),
  reference: z.string().trim().max(40).optional().default(""),
  note: z.string().trim().max(300, "The note is too long.").optional().default(""),
});
export type RecordPaymentInput = z.input<typeof recordSchema>;

/** Staff record any payment, including cash. It counts at once (it is verified by the person recording it). */
export async function recordPayment(db: Db, bookingId: number, input: RecordPaymentInput, now: Date = new Date()): Promise<number> {
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) throw new RuleError(parsed.error.issues[0].message);
  const data = parsed.data;
  const reference = data.method === "gcash" || data.reference ? normalizeReference(data.reference) : null;
  return writeTx(db, async (t) => {
    const booking = await loadBooking(t, bookingId);
    if (reference) await assertReferenceFree(t, reference);
    const stamp = now.toISOString();
    const id = await insertId(
      t,
      "insert into payments (booking_id, kind, amount, method, reference, status, note, created_at, verified_at) values ($1, $2, $3, $4, $5, 'verified', $6, $7, $7)",
      [bookingId, data.kind, data.amount, data.method, reference, data.note || null, stamp],
    );
    await confirmIfFirst(t, booking, data.kind, stamp);
    return id;
  });
}

/** A verified payment toward the price confirms a pending booking (4.5, first row). */
async function confirmIfFirst(db: Db, booking: Booking, kind: PaymentKind, stamp: string) {
  if (booking.status !== "pending" || !["deposit", "balance", "full"].includes(kind)) return;
  const to = nextStatus(booking.status, "verify_first_payment");
  const changed = await db.run("update bookings set status = $1, updated_at = $2 where id = $3 and status = 'pending'", [to, stamp, booking.id]);
  // The stockroom hears about a booking once it is confirmed (SPEC-07 section 6.2); `db` is the caller's transaction.
  if (changed.rowCount === 1) await queueBookingEvent(db, booking.id, "booking.confirmed");
}

async function loadSubmitted(db: Db, paymentId: number): Promise<Payment> {
  const payment = await db.get<Payment>("select * from payments where id = $1", [paymentId]);
  if (!payment) throw new RuleError("That payment was not found.");
  if (payment.status === "verified") throw new RuleError("That payment is already verified. A verified payment cannot be changed; record a new entry to correct it.");
  if (payment.status === "rejected") throw new RuleError("That payment was already rejected.");
  return payment;
}

export async function verifyPayment(db: Db, paymentId: number, now: Date = new Date()): Promise<void> {
  await writeTx(db, async (t) => {
    const payment = await loadSubmitted(t, paymentId);
    const booking = await loadBooking(t, payment.booking_id);
    const stamp = now.toISOString();
    await t.run("update payments set status = 'verified', verified_at = $1 where id = $2 and status = 'submitted'", [stamp, paymentId]);
    await confirmIfFirst(t, booking, payment.kind, stamp);
  });
}

/** Rejecting the first payment of a pending booking cancels it and frees the date (4.5, second row). */
export async function rejectPayment(db: Db, paymentId: number, now: Date = new Date()): Promise<void> {
  await writeTx(db, async (t) => {
    const payment = await loadSubmitted(t, paymentId);
    const booking = await loadBooking(t, payment.booking_id);
    const stamp = now.toISOString();
    await t.run("update payments set status = 'rejected' where id = $1 and status = 'submitted'", [paymentId]);
    const first = await t.get<{ id: number }>("select id from payments where booking_id = $1 order by id limit 1", [booking.id]);
    if (booking.status === "pending" && first?.id === paymentId) {
      const to = nextStatus(booking.status, "reject_first_payment");
      await t.run(
        "update bookings set status = $1, cancel_reason = $2, updated_at = $3, cancelled_at = $3 where id = $4 and status = 'pending'",
        [to, "The payment could not be verified.", stamp, booking.id],
      );
    }
  });
}

export const KIND_LABEL: Record<PaymentKind, string> = {
  deposit: "Deposit",
  balance: "Balance",
  full: "Full payment",
  damage_deposit: "Damage deposit",
  damage_refund: "Damage deposit returned",
  refund: "Refund",
  credit: "Credit",
};
