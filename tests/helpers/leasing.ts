import { randomUUID } from "node:crypto";
import type { Actor, Cast, TestDb } from "./db";
import { makeListedBed, makeListedUnit } from "./inventory";

/** Fixtures for money tests: made-up people and leases, built through the same rule functions the app uses. */

export const RENT = 1_000_000; // ₱10,000.00

export type ChargeLine = { id: string; type: string; period_start: string | null; amount: number; paid: number; due_date: string; status: string };

export function leasing(db: TestDb, cast: Cast, property: string) {
  let serial = 0;

  const call = <T = Record<string, string>>(actor: Actor, text: string, params: unknown[] = []) => db.as(actor, (run) => run<T>(text, params));

  /** A new made-up person with a login. */
  async function person(): Promise<{ id: string }> {
    serial += 1;
    return { id: await db.createUser(`money.person${serial}.${Math.random().toString(36).slice(2, 8)}@example.test`, { meta: { full_name: `Test Tenant ${serial}` } }) };
  }

  /** A listed unit: rent ₱10,000, two months deposit, one month advance. */
  const unitForRent = (fields: Record<string, unknown> = {}) =>
    makeListedUnit(db, property, { monthly_rent_centavos: RENT, deposit_months: 2, advance_months: 1, ...fields });

  const bedForRent = (fields: Record<string, unknown> = {}) => makeListedBed(db, property, fields);

  async function applyFor(who: Actor, listingId: string, months: number | null = 6) {
    const [row] = await call(who, "select rentals.submit_application($1, current_date + 10, $2, 1, '', null, true) as id", [listingId, months]);
    return row.id;
  }

  /** Applies, has staff approve, and returns the draft lease that approval made (rule 13). */
  async function draftLease(who: { id: string }, listingId: string) {
    const applicationId = await applyFor(who, listingId);
    await call(cast.staff, "select rentals.approve_application($1, '')", [applicationId]);
    const [row] = await db.sql.query<{ id: string }>("select id from rentals.leases where application_id = $1", [applicationId]);
    return { leaseId: row.id, applicationId };
  }

  const setTerms = (leaseId: string, start: string, end: string, options: { rent?: number; dueDay?: number; deposit?: number; advance?: number } = {}) =>
    call(cast.staff, "select rentals.save_lease_terms($1, $2, $3, $4, $5, $6, $7)", [
      leaseId, start, end, options.rent ?? RENT, options.dueDay ?? 5, options.deposit ?? 2 * RENT, options.advance ?? RENT,
    ]);

  /**
   * An active lease from 2027-01-16 to 2027-04-15, rent ₱10,000 due on the 5th,
   * deposit ₱20,000, advance ₱10,000. Its charges, worked by hand:
   *   rent Jan 16–31  516,129 (1,000,000 × 16 / 31)   due Jan 16
   *   advance       1,000,000                         due Jan 16
   *   deposit       2,000,000                         due Jan 16
   *   rent Feb      1,000,000                         due Feb 5
   *   rent Mar      1,000,000                         due Mar 5
   *   rent Apr 1–15   500,000 (1,000,000 × 15 / 30)   due Apr 5
   *   total         6,016,129
   */
  async function activeLease(who?: { id: string }, start = "2027-01-16", end = "2027-04-15", options: Parameters<typeof setTerms>[3] = {}) {
    const tenant = who ?? (await person());
    const unit = await unitForRent();
    const made = await draftLease(tenant, unit);
    await setTerms(made.leaseId, start, end, options);
    await call(cast.staff, "select rentals.activate_lease($1)", [made.leaseId]);
    return { ...made, unit, tenant };
  }

  /** Charges in the order rule 37 pays them. */
  const charges = (leaseId: string, where = "status <> 'void'") =>
    db.sql.query<ChargeLine>(
      `select id, type, period_start::text, amount_centavos::int as amount, paid_centavos::int as paid, due_date::text, status
       from rentals.charges where lease_id = $1 and ${where}
       order by due_date, rentals.charge_type_rank(type), created_at, id`,
      [leaseId],
    );

  /** Staff record an offline payment; returns the payment id. */
  async function pay(leaseId: string, amount: number, options: { method?: string; first?: string[]; actor?: Actor; paidOn?: string | null } = {}) {
    const [row] = await call(options.actor ?? cast.staff, "select rentals.record_payment($1, $2, $3, $4, 'REF-1', '', $5) as id", [
      leaseId, amount, options.method ?? "cash", options.paidOn ?? null, options.first ?? null,
    ]);
    return row.id;
  }

  const payment = async (id: string) =>
    (await db.sql.query<{ status: string; amount: number; applied: number; refunded: number; lease_id: string | null; method: string }>(
      "select status, amount_centavos::int as amount, applied_centavos::int as applied, refunded_centavos::int as refunded, lease_id, method from rentals.payments where id = $1",
      [id],
    ))[0];

  /**
   * Fills in and completes a checklist of a lease (rules 19 and 20): every
   * line gets a condition and one photo. Returns the checklist's id.
   */
  async function completeChecklist(leaseId: string, kind: "move_in" | "move_out" = "move_out", options: { by?: { id: string }; condition?: string } = {}) {
    const by = options.by ?? cast.staff;
    const [{ id }] = await call(by, kind === "move_in" ? "select rentals.open_move_in($1) as id" : "select rentals.start_move_out($1) as id", [leaseId]);
    const items = await db.sql.query<{ id: string }>("select id from rentals.inspection_items where inspection_id = $1 order by sort_order", [id]);
    for (const item of items) {
      await call(by, "select rentals.save_inspection_item($1, $2, '', $3)", [item.id, options.condition ?? "good", [`${by.id}/checklists/${randomUUID()}.jpg`]]);
    }
    await call(by, "select rentals.complete_inspection($1)", [id]);
    return id;
  }

  /** Completes the move-out checklist, then ends the lease (rule 19). */
  async function moveOutAndEnd(leaseId: string, reason = "") {
    await completeChecklist(leaseId, "move_out");
    await call(cast.staff, "select rentals.end_lease($1, $2)", [leaseId, reason]);
  }

  return { completeChecklist, moveOutAndEnd, call, person, unitForRent, bedForRent, applyFor, draftLease, setTerms, activeLease, charges, pay, payment };
}
