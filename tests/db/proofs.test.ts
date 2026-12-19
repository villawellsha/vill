import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPrivatePath, privatePath } from "@/lib/storage/private-paths";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";
import { makeProperty } from "../helpers/inventory";
import { leasing } from "../helpers/leasing";

let db: TestDb;
let cast: Cast;
let kit: ReturnType<typeof leasing>;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  const property = await makeProperty(db, "Test Property A");
  await db.as(cast.admin, (run) => run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2)", [property, cast.caretaker.id]));
  kit = leasing(db, cast, property);
});
afterAll(() => db.close());

const proofPath = (owner: { id: string }) => `${owner.id}/proofs/${randomUUID()}.jpg`;

type ProofOptions = { method?: string; paidOn?: string | null; path?: string | null; first?: string[] | null; actor?: Actor };

/** The tenant sends a proof; returns the payment id. */
async function send(tenant: { id: string }, leaseId: string, amount: number, options: ProofOptions = {}) {
  const [row] = await kit.call(options.actor ?? tenant, "select rentals.submit_payment_proof($1, $2, $3, $4, 'REF-22', $5, $6) as id", [
    leaseId,
    amount,
    options.method ?? "bank",
    options.paidOn === undefined ? "2026-12-01" : options.paidOn,
    options.path === undefined ? proofPath(tenant) : options.path,
    options.first ?? null,
  ]);
  return row.id;
}

const ledgerCount = async (leaseId: string) => (await db.sql.query<{ n: number }>("select count(*)::int as n from rentals.ledger_entries where lease_id = $1", [leaseId]))[0].n;
const receiptCount = async (paymentId: string) => (await db.sql.query<{ n: number }>("select count(*)::int as n from rentals.receipts where payment_id = $1", [paymentId]))[0].n;

describe("rule 30: a tenant's proof stays pending_review until staff decide", () => {
  it("a proof is saved as waiting: no charge changes, no receipt, no ledger row", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const paymentId = await send(tenant, leaseId, 516_129);
    expect(await kit.payment(paymentId)).toMatchObject({ status: "pending_review", amount: 516_129, applied: 0, method: "bank", lease_id: leaseId });
    expect((await kit.charges(leaseId)).every((charge) => charge.status === "unpaid" && charge.paid === 0)).toBe(true);
    expect(await receiptCount(paymentId)).toBe(0);
    expect(await ledgerCount(leaseId)).toBe(0);
    const [row] = await db.sql.query<{ payer_id: string; created_by: string; proof_path: string }>("select payer_id, created_by, proof_path from rentals.payments where id = $1", [paymentId]);
    expect(row.payer_id).toBe(tenant.id);
    expect(row.created_by).toBe(tenant.id);
    expect(row.proof_path.startsWith(`${tenant.id}/proofs/`)).toBe(true);
  });

  it("only the tenant of the lease can send one; anyone else is told it cannot be found", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const other = await kit.person();
    for (const actor of [other, cast.tenant, cast.employee, cast.caretaker, cast.staff, cast.admin] as { id: string }[]) {
      await expect(send(actor, leaseId, 100)).rejects.toThrow(/could not be found/);
    }
    await expect(send(tenant, leaseId, 100, { actor: "anon" })).rejects.toThrow(/permission denied/);
  });

  it("refuses cash, a missing or foreign file, a future date, a zero amount, more than is owed, and a charge of another lease", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const other = await kit.activeLease();
    await expect(send(tenant, leaseId, 100, { method: "cash" })).rejects.toThrow(/Cash is paid at our office/);
    await expect(send(tenant, leaseId, 100, { method: "gateway" })).rejects.toThrow(/bank transfer or e-wallet/);
    await expect(send(tenant, leaseId, 100, { path: null })).rejects.toThrow(/Attach a photo or screenshot/);
    await expect(send(tenant, leaseId, 100, { path: `${tenant.id}/ids/${randomUUID()}.jpg` })).rejects.toThrow(/Attach a photo or screenshot/);
    await expect(send(tenant, leaseId, 100, { path: proofPath(other.tenant) })).rejects.toThrow(/Attach a photo or screenshot/);
    await expect(send(tenant, leaseId, 100, { path: `${tenant.id}/proofs/${randomUUID()}.exe` })).rejects.toThrow(/Attach a photo or screenshot/);
    await expect(send(tenant, leaseId, 100, { paidOn: "2999-01-01" })).rejects.toThrow(/cannot be in the future/);
    await expect(send(tenant, leaseId, 100, { paidOn: null })).rejects.toThrow(/Enter the date/);
    await expect(send(tenant, leaseId, 0)).rejects.toThrow(/Enter the amount you sent/);
    // The lease owes 6,016,129 in all.
    await expect(send(tenant, leaseId, 6_016_130)).rejects.toThrow(/more than what you owe \(₱60,161\.29\)/);
    const [foreign] = await kit.charges(other.leaseId);
    await expect(send(tenant, leaseId, 100, { first: [foreign.id] })).rejects.toThrow(/not open on this lease/);
    expect((await db.sql.query<{ n: number }>("select count(*)::int as n from rentals.payments where lease_id = $1", [leaseId]))[0].n).toBe(0);
  });

  it("one file is the proof of one payment", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const path = proofPath(tenant);
    await send(tenant, leaseId, 100, { path });
    await expect(send(tenant, leaseId, 100, { path })).rejects.toThrow(/already sent as a proof/);
  });

  it("SPEC §7 rate limit: the sixth proof within an hour is refused", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    for (let index = 0; index < 5; index += 1) await send(tenant, leaseId, 100);
    await expect(send(tenant, leaseId, 100)).rejects.toThrow(/wait an hour/);
    // An hour later the person may send again.
    await db.sql.query("alter table rentals.payments disable trigger payments_guard");
    await db.sql.query("update rentals.payments set created_at = created_at - interval '2 hours' where lease_id = $1", [leaseId]);
    await db.sql.query("alter table rentals.payments enable trigger payments_guard");
    await send(tenant, leaseId, 100);
  });

  it("no more than ten proofs wait for review on one lease", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    for (let index = 0; index < 10; index += 1) {
      await send(tenant, leaseId, 100);
      if (index === 4) {
        await db.sql.query("alter table rentals.payments disable trigger payments_guard");
        await db.sql.query("update rentals.payments set created_at = created_at - interval '2 hours' where lease_id = $1", [leaseId]);
        await db.sql.query("alter table rentals.payments enable trigger payments_guard");
      }
    }
    await db.sql.query("alter table rentals.payments disable trigger payments_guard");
    await db.sql.query("update rentals.payments set created_at = created_at - interval '2 hours' where lease_id = $1", [leaseId]);
    await db.sql.query("alter table rentals.payments enable trigger payments_guard");
    await expect(send(tenant, leaseId, 100)).rejects.toThrow(/already waiting for our staff/);
  });
});

describe("rule 33: approving a proof confirms the payment; rejecting needs a reason and leaves the charge unpaid", () => {
  it("approval applies the money oldest first, gives one receipt and one ledger row (worked by hand)", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    // ₱8,000.00 by e-wallet: January rent 516,129 is paid; 800,000 − 516,129 = 283,871 goes on the advance.
    const paymentId = await send(tenant, leaseId, 800_000, { method: "ewallet" });
    await kit.call(cast.staff, "select rentals.approve_payment_proof($1)", [paymentId]);
    expect(await kit.payment(paymentId)).toMatchObject({ status: "confirmed", amount: 800_000, applied: 800_000 });
    expect((await kit.charges(leaseId)).slice(0, 3).map((charge) => [charge.type, charge.paid, charge.status])).toEqual([
      ["rent", 516_129, "paid"],
      ["advance", 283_871, "partial"],
      ["deposit", 0, "unpaid"],
    ]);
    expect(await receiptCount(paymentId)).toBe(1);
    const ledger = await db.sql.query("select type, amount_centavos::int as amount, direction, note from rentals.ledger_entries where payment_id = $1", [paymentId]);
    expect(ledger).toEqual([{ type: "payment", amount: 800_000, direction: "in", note: "E-wallet" }]);
    const [row] = await db.sql.query<{ reviewed_by: string; received_by: string; reviewed: boolean }>("select reviewed_by, received_by, reviewed_at is not null as reviewed from rentals.payments where id = $1", [paymentId]);
    expect(row).toEqual({ reviewed_by: cast.staff.id, received_by: cast.staff.id, reviewed: true });
    expect((await db.sql.query<{ n: number }>("select count(*)::int as n from rentals.audit_log where action = 'payment.proof_approved' and record_id = $1", [paymentId]))[0].n).toBe(1);

    // A second approval, or a rejection after it, is refused, and nothing is counted twice.
    await expect(kit.call(cast.staff, "select rentals.approve_payment_proof($1)", [paymentId])).rejects.toThrow(/already reviewed/);
    await expect(kit.call(cast.admin, "select rentals.reject_payment_proof($1, 'Changed my mind')", [paymentId])).rejects.toThrow(/already reviewed/);
    expect(await receiptCount(paymentId)).toBe(1);
    expect(await ledgerCount(leaseId)).toBe(1);
    expect((await kit.charges(leaseId))[0].paid).toBe(516_129);
  });

  it("the charges the tenant ticked are paid first", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const deposit = (await kit.charges(leaseId)).find((charge) => charge.type === "deposit")!;
    const paymentId = await send(tenant, leaseId, 2_000_000, { first: [deposit.id] });
    await kit.call(cast.admin, "select rentals.approve_payment_proof($1)", [paymentId]);
    const after = await kit.charges(leaseId);
    expect(after.find((charge) => charge.id === deposit.id)).toMatchObject({ paid: 2_000_000, status: "paid" });
    expect(after[0]).toMatchObject({ type: "rent", paid: 0, status: "unpaid" });
  });

  it("a rejection needs a reason, keeps it for the tenant, and changes no charge", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const paymentId = await send(tenant, leaseId, 516_129);
    await expect(kit.call(cast.staff, "select rentals.reject_payment_proof($1, '')", [paymentId])).rejects.toThrow(/Give a reason/);
    await expect(kit.call(cast.staff, "select rentals.reject_payment_proof($1, ' x ')", [paymentId])).rejects.toThrow(/Give a reason/);
    await kit.call(cast.staff, "select rentals.reject_payment_proof($1, 'The amount on the screenshot is different.')", [paymentId]);
    expect(await kit.payment(paymentId)).toMatchObject({ status: "rejected", applied: 0 });
    const [row] = await db.as(tenant, (run) => run<{ status: string; rejected_reason: string }>("select status, rejected_reason from rentals.payments where id = $1", [paymentId]));
    expect(row).toEqual({ status: "rejected", rejected_reason: "The amount on the screenshot is different." });
    expect((await kit.charges(leaseId)).every((charge) => charge.status === "unpaid" && charge.paid === 0)).toBe(true);
    expect(await receiptCount(paymentId)).toBe(0);
    expect(await ledgerCount(leaseId)).toBe(0);
    // A rejected proof stays rejected.
    await expect(kit.call(cast.staff, "select rentals.approve_payment_proof($1)", [paymentId])).rejects.toThrow(/already reviewed/);
    // The tenant can send a new one.
    await send(tenant, leaseId, 516_129);
  });

  it("only office staff review a proof", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const paymentId = await send(tenant, leaseId, 100);
    for (const actor of [tenant, cast.tenant, cast.employee, cast.caretaker] as Actor[]) {
      await expect(kit.call(actor, "select rentals.approve_payment_proof($1)", [paymentId])).rejects.toThrow(/Only office staff/);
      await expect(kit.call(actor, "select rentals.reject_payment_proof($1, 'No thanks')", [paymentId])).rejects.toThrow(/Only office staff/);
    }
    await expect(kit.call("anon", "select rentals.approve_payment_proof($1)", [paymentId])).rejects.toThrow(/permission denied/);
    await expect(kit.call("anon", "select rentals.reject_payment_proof($1, 'No thanks')", [paymentId])).rejects.toThrow(/permission denied/);
    expect(await kit.payment(paymentId)).toMatchObject({ status: "pending_review" });
  });

  it("when less is owed by the time it is approved, the rest stays on the payment, not yet applied", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    // The tenant sends a proof for everything, 6,016,129; before review, staff record 16,129 in cash.
    const paymentId = await send(tenant, leaseId, 6_016_129);
    await kit.pay(leaseId, 16_129);
    await kit.call(cast.staff, "select rentals.approve_payment_proof($1)", [paymentId]);
    // 6,016,129 − 16,129 = 6,000,000 was still owed, so 6,000,000 is applied and 16,129 is held.
    expect(await kit.payment(paymentId)).toMatchObject({ status: "confirmed", amount: 6_016_129, applied: 6_000_000 });
    expect((await kit.charges(leaseId)).every((charge) => charge.status === "paid")).toBe(true);
  });
});

describe("Row Level Security: a proof waiting for review", () => {
  it("the tenant and office staff read it; other tenants, employees and caretakers do not; nobody changes it directly", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const paymentId = await send(tenant, leaseId, 100);
    const count = async (actor: Actor) => (await kit.call<{ n: number }>(actor, "select count(*)::int as n from rentals.payments where id = $1", [paymentId]))[0].n;
    expect(await count(tenant)).toBe(1);
    expect(await count(cast.staff)).toBe(1);
    expect(await count(cast.admin)).toBe(1);
    const other = await kit.person();
    for (const actor of [other, cast.tenant, cast.employee, cast.caretaker] as Actor[]) expect(await count(actor)).toBe(0);
    await expect(count("anon")).rejects.toThrow(/permission denied/);
    for (const actor of [tenant, cast.staff, cast.admin] as Actor[]) {
      await expect(kit.call(actor, "update rentals.payments set status = 'confirmed' where id = $1", [paymentId])).rejects.toThrow(/permission denied/);
      await expect(kit.call(actor, "insert into rentals.payments (lease_id, payer_id, method, amount_centavos) values ($1, $2, 'bank', 100)", [leaseId, tenant.id])).rejects.toThrow(/permission denied/);
    }
  });
});

describe("where a proof file is kept (rule 27)", () => {
  it("under the tenant's own folder, with a new name", () => {
    const owner = randomUUID();
    const file = randomUUID();
    expect(privatePath(owner, "proofs", file, "image/png")).toBe(`${owner}/proofs/${file}.png`);
    expect(isPrivatePath(`${owner}/proofs/${file}.png`, "proofs", owner)).toBe(true);
    expect(isPrivatePath(`${owner}/proofs/${file}.png`, "proofs", randomUUID())).toBe(false);
    expect(isPrivatePath(`${owner}/ids/${file}.png`, "proofs", owner)).toBe(false);
    expect(isPrivatePath(`${owner}/proofs/../${file}.png`, "proofs", owner)).toBe(false);
  });
});
