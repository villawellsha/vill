import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addLateFees, sendPaymentReminders } from "@/lib/billing/jobs";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";
import { makeProperty } from "../helpers/inventory";
import { leasing } from "../helpers/leasing";
import { fakeEmail } from "../helpers/people";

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

const one = async <T>(text: string, params: unknown[] = []) => (await db.sql.query<T>(text, params))[0];
const setSetting = (key: string, value: unknown) => db.sql.query("update rentals.settings set value = $2::jsonb where key = $1", [key, JSON.stringify(value)]);

const ledger = (leaseId: string) =>
  db.sql.query<{ type: string; amount: number; direction: string; payment_id: string | null }>(
    "select type, amount_centavos::int as amount, direction, payment_id from rentals.ledger_entries where lease_id = $1 order by occurred_at, created_at, id",
    [leaseId],
  );

describe("rule 16: a charge's status follows its payments", () => {
  it("nothing paid is unpaid, part paid is partial, fully paid is paid", async () => {
    const { leaseId } = await kit.activeLease();
    const before = await kit.charges(leaseId);
    expect(before.every((charge) => charge.status === "unpaid" && charge.paid === 0)).toBe(true);

    // The first charge in line is January's rent, ₱5,161.29. Pay ₱2,000.00 of it.
    await kit.pay(leaseId, 200_000);
    expect((await kit.charges(leaseId))[0]).toMatchObject({ type: "rent", amount: 516_129, paid: 200_000, status: "partial" });
    // The other ₱3,161.29 completes it.
    await kit.pay(leaseId, 316_129);
    const after = await kit.charges(leaseId);
    expect(after[0]).toMatchObject({ paid: 516_129, status: "paid" });
    expect(after.slice(1).every((charge) => charge.status === "unpaid")).toBe(true);
  });

  it("no role sets the status or the amount paid by hand, not even the privileged connection", async () => {
    const { leaseId } = await kit.activeLease();
    const [charge] = await kit.charges(leaseId);
    for (const actor of [cast.staff, cast.admin] as Actor[]) {
      await expect(kit.call(actor, "update rentals.charges set status = 'paid' where id = $1", [charge.id])).rejects.toThrow(/permission denied/);
    }
    await expect(kit.call("app_rentals", "update rentals.charges set status = 'paid' where id = $1", [charge.id])).rejects.toThrow(/never set by hand/);
    await expect(kit.call("app_rentals", "update rentals.charges set paid_centavos = 5 where id = $1", [charge.id])).rejects.toThrow(/never set by hand/);
    await expect(
      kit.call("app_rentals", "insert into rentals.charges (lease_id, type, amount_centavos, due_date, paid_centavos) values ($1, 'other', 100, current_date, 50)", [leaseId]),
    ).rejects.toThrow(/starts unpaid/);
  });

  it("a payment row is never edited or deleted, and neither is what it was applied to", async () => {
    const { leaseId } = await kit.activeLease();
    const paymentId = await kit.pay(leaseId, 100_000);
    await expect(kit.call("app_rentals", "update rentals.payments set amount_centavos = 1 where id = $1", [paymentId])).rejects.toThrow(/not edited/);
    await expect(kit.call("app_rentals", "update rentals.payments set note = 'x' where id = $1", [paymentId])).rejects.toThrow(/not edited/);
    await expect(db.sql.query("delete from rentals.payments where id = $1", [paymentId])).rejects.toThrow(/append-only/);
    await expect(db.sql.query("update rentals.payment_allocations set amount_centavos = 1 where payment_id = $1", [paymentId])).rejects.toThrow(/append-only/);
    await expect(db.sql.query("delete from rentals.payment_allocations where payment_id = $1", [paymentId])).rejects.toThrow(/append-only/);
  });
});

describe("rule 37: a payment is applied oldest due date first (worked by hand)", () => {
  it("₱20,000.00 goes to January rent, then the advance, then part of the deposit", async () => {
    const { leaseId } = await kit.activeLease();
    // Due Jan 16: rent 516,129, advance 1,000,000, deposit 2,000,000. Same due date: rent, advance, deposit.
    // 2,000,000 − 516,129 = 1,483,871.  1,483,871 − 1,000,000 = 483,871 on the deposit.
    const first = await kit.pay(leaseId, 2_000_000);
    expect((await kit.charges(leaseId)).map((charge) => [charge.type, charge.paid, charge.status])).toEqual([
      ["rent", 516_129, "paid"],
      ["advance", 1_000_000, "paid"],
      ["deposit", 483_871, "partial"],
      ["rent", 0, "unpaid"],
      ["rent", 0, "unpaid"],
      ["rent", 0, "unpaid"],
    ]);
    expect(await kit.payment(first)).toMatchObject({ status: "confirmed", amount: 2_000_000, applied: 2_000_000 });

    // A second ₱20,000.00: the deposit needs 2,000,000 − 483,871 = 1,516,129; the other 483,871 goes to February.
    await kit.pay(leaseId, 2_000_000);
    expect((await kit.charges(leaseId)).map((charge) => [charge.type, charge.paid, charge.status])).toEqual([
      ["rent", 516_129, "paid"],
      ["advance", 1_000_000, "paid"],
      ["deposit", 2_000_000, "paid"],
      ["rent", 483_871, "partial"],
      ["rent", 0, "unpaid"],
      ["rent", 0, "unpaid"],
    ]);
    // Total charged 6,016,129; paid 4,000,000; still owed 2,016,129.
    expect((await one<{ owed: number }>("select rentals.lease_outstanding($1)::int as owed", [leaseId])).owed).toBe(2_016_129);
  });

  it("a charge the payer names is paid first; the rest still goes oldest first", async () => {
    const { leaseId } = await kit.activeLease();
    const march = (await kit.charges(leaseId)).find((charge) => charge.period_start === "2027-03-01")!;
    // 1,200,000 named for March (1,000,000): March is paid, and 200,000 goes to January's rent.
    await kit.pay(leaseId, 1_200_000, { first: [march.id] });
    const after = await kit.charges(leaseId);
    expect(after.find((charge) => charge.id === march.id)).toMatchObject({ paid: 1_000_000, status: "paid" });
    expect(after[0]).toMatchObject({ type: "rent", paid: 200_000, status: "partial" });
  });

  it("more than what is owed is refused, and so is a charge of another lease", async () => {
    const a = await kit.activeLease();
    const b = await kit.activeLease();
    // Owed: 6,016,129. One centavo more is refused; nothing is recorded.
    await expect(kit.pay(a.leaseId, 6_016_130)).rejects.toThrow(/more than what is owed on this lease \(₱60,161\.29\)/);
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.payments where lease_id = $1", [a.leaseId])).n).toBe(0);
    const [foreign] = await kit.charges(b.leaseId);
    await expect(kit.pay(a.leaseId, 100, { first: [foreign.id] })).rejects.toThrow(/does not belong to this lease/);
    // Exactly what is owed is accepted, and then nothing more.
    await kit.pay(a.leaseId, 6_016_129);
    expect((await kit.charges(a.leaseId)).every((charge) => charge.status === "paid")).toBe(true);
    await expect(kit.pay(a.leaseId, 1)).rejects.toThrow(/Nothing is owed/);
  });

  it("refuses an amount of zero, a method staff cannot enter, a future date, and a draft lease", async () => {
    const { leaseId } = await kit.activeLease();
    await expect(kit.pay(leaseId, 0)).rejects.toThrow(/Enter the amount received/);
    await expect(kit.pay(leaseId, 100, { method: "gateway" })).rejects.toThrow(/cash, bank transfer or e-wallet/);
    await expect(kit.pay(leaseId, 100, { paidOn: "2999-01-01" })).rejects.toThrow(/cannot be in the future/);
    const tenant = await kit.person();
    const draft = await kit.draftLease(tenant, await kit.unitForRent());
    await expect(kit.pay(draft.leaseId, 100)).rejects.toThrow(/active or ended lease/);
  });

  it("only office staff record a payment", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    for (const actor of [tenant, cast.tenant, cast.employee, cast.caretaker] as Actor[]) {
      await expect(kit.pay(leaseId, 100, { actor })).rejects.toThrow(/Only office staff can record a payment/);
    }
    await expect(kit.pay(leaseId, 100, { actor: "anon" })).rejects.toThrow(/permission denied/);
    await kit.pay(leaseId, 100, { actor: cast.admin });
  });
});

describe("rule 38: one receipt per confirmed payment, numbered from one sequence", () => {
  it("each payment gets the next number, and the lines add up to the payment", async () => {
    const { leaseId } = await kit.activeLease();
    const first = await kit.pay(leaseId, 600_000);
    const second = await kit.pay(leaseId, 50_000, { method: "bank" });
    const receipts = await db.sql.query<{ payment_id: string; number: number; amount: number; method: string; lines: { description: string; amount_centavos: number }[]; issued_to: string }>(
      "select payment_id, number::int as number, amount_centavos::int as amount, method, lines, issued_to from rentals.receipts where payment_id = any($1) order by number",
      [[first, second]],
    );
    expect(receipts.map((receipt) => receipt.payment_id)).toEqual([first, second]);
    expect(receipts[1].number).toBe(receipts[0].number + 1);
    // 600,000 = 516,129 (January rent) + 83,871 (advance).
    expect(receipts[0].lines).toEqual([
      { description: "Rent: Jan 16, 2027 to Jan 31, 2027", amount_centavos: 516_129 },
      { description: "Advance rent", amount_centavos: 83_871 },
    ]);
    expect(receipts[0].lines.reduce((sum, line) => sum + line.amount_centavos, 0)).toBe(receipts[0].amount);
    expect(receipts[1]).toMatchObject({ amount: 50_000, method: "bank", lines: [{ description: "Advance rent", amount_centavos: 50_000 }] });
    expect(receipts[0].issued_to).toMatch(/^Test Tenant \d+$/);
  });

  it("a receipt is never edited or deleted, and a payment never gets a second one", async () => {
    const { leaseId } = await kit.activeLease();
    const paymentId = await kit.pay(leaseId, 100);
    await expect(db.sql.query("update rentals.receipts set amount_centavos = 1 where payment_id = $1", [paymentId])).rejects.toThrow(/append-only/);
    await expect(db.sql.query("delete from rentals.receipts where payment_id = $1", [paymentId])).rejects.toThrow(/append-only/);
    const before = await one<{ id: string }>("select id from rentals.receipts where payment_id = $1", [paymentId]);
    const again = await one<{ id: string }>("select rentals.receipt_issue($1) as id", [paymentId]);
    expect(again.id).toBe(before.id);
    await expect(db.sql.query("insert into rentals.receipts (payment_id, number, amount_centavos, method) values ($1, 999999, 1, 'cash')", [paymentId])).rejects.toThrow(/receipts_payment_unique/);
  });

  it("keeps the business details as they were when it was issued", async () => {
    const { leaseId } = await kit.activeLease();
    await setSetting("business_name", "Test Business (made up)");
    const paymentId = await kit.pay(leaseId, 100);
    await setSetting("business_name", "");
    const receipt = await one<{ business: Record<string, string> }>("select business from rentals.receipts where payment_id = $1", [paymentId]);
    expect(receipt.business.business_name).toBe("Test Business (made up)");
  });
});

describe("rule 41: every movement of money is one append-only ledger row", () => {
  it("one `payment` row, money in, for each payment", async () => {
    const { leaseId } = await kit.activeLease();
    const first = await kit.pay(leaseId, 300_000);
    const second = await kit.pay(leaseId, 200_000, { method: "ewallet" });
    expect(await ledger(leaseId)).toEqual([
      { type: "payment", amount: 300_000, direction: "in", payment_id: first },
      { type: "payment", amount: 200_000, direction: "in", payment_id: second },
    ]);
  });

  it("the ledger cannot be changed, by anyone", async () => {
    const { leaseId } = await kit.activeLease();
    await kit.pay(leaseId, 100);
    await expect(db.sql.query("update rentals.ledger_entries set amount_centavos = 1 where lease_id = $1", [leaseId])).rejects.toThrow(/append-only/);
    await expect(db.sql.query("delete from rentals.ledger_entries where lease_id = $1", [leaseId])).rejects.toThrow(/append-only/);
    await expect(db.sql.query("truncate rentals.ledger_entries")).rejects.toThrow(/append-only/);
    await expect(kit.call(cast.admin, "insert into rentals.ledger_entries (type, amount_centavos, direction) values ('payment', 1, 'in')")).rejects.toThrow(/permission denied/);
  });
});

describe("voiding a charge by hand (SPEC §5.5: a paid charge needs an admin)", () => {
  async function leaseWithFee() {
    const made = await kit.activeLease();
    const [fee] = await db.sql.query<{ id: string }>(
      "insert into rentals.charges (lease_id, type, amount_centavos, due_date, description) values ($1, 'other', 50000, '2027-01-10', 'Key card') returning id",
      [made.leaseId],
    );
    return { ...made, feeId: fee.id };
  }

  it("staff void an unpaid charge with a reason; it owes nothing afterwards and is in the audit log", async () => {
    const { leaseId, feeId } = await leaseWithFee();
    await expect(kit.call(cast.staff, "select rentals.void_charge($1, '')", [feeId])).rejects.toThrow(/Give a reason/);
    await kit.call(cast.staff, "select rentals.void_charge($1, 'Charged by mistake')", [feeId]);
    expect(await one("select status, void_reason from rentals.charges where id = $1", [feeId])).toEqual({ status: "void", void_reason: "Charged by mistake" });
    expect((await one<{ owed: number }>("select rentals.lease_outstanding($1)::int as owed", [leaseId])).owed).toBe(6_016_129);
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.audit_log where action = 'charge.voided' and record_id = $1", [feeId])).n).toBe(1);
    await expect(kit.call(cast.staff, "select rentals.void_charge($1, 'Again')", [feeId])).rejects.toThrow(/already void/);
  });

  it("a charge with a payment on it: staff are refused, an admin voids it, and the money is released, not lost", async () => {
    const { leaseId, feeId } = await leaseWithFee();
    // The fee is due first (Jan 10), so ₱500.00 pays exactly it.
    const paymentId = await kit.pay(leaseId, 50_000);
    expect(await one("select status from rentals.charges where id = $1", [feeId])).toEqual({ status: "paid" });
    await expect(kit.call(cast.staff, "select rentals.void_charge($1, 'Waived')", [feeId])).rejects.toThrow(/Only an admin can void it/);

    await kit.call(cast.admin, "select rentals.void_charge($1, 'Waived')", [feeId]);
    expect(await one("select status, paid_centavos::int as paid from rentals.charges where id = $1", [feeId])).toEqual({ status: "void", paid: 0 });
    // The payment keeps its amount; nothing is applied now, so all ₱500.00 is "not yet applied".
    expect(await kit.payment(paymentId)).toMatchObject({ amount: 50_000, applied: 0, refunded: 0 });
    expect((await one<{ left: number }>("select rentals.payment_unapplied($1)::int as left", [paymentId])).left).toBe(50_000);
    // Ledger: the payment in, then one `void` row for the ₱500.00 that moved no cash.
    expect((await ledger(leaseId)).map((row) => [row.type, row.amount, row.direction])).toEqual([
      ["payment", 50_000, "in"],
      ["void", 50_000, "none"],
    ]);

    // Staff apply the released money to the charge they choose: March's rent.
    const march = (await kit.charges(leaseId)).find((charge) => charge.period_start === "2027-03-01")!;
    const [applied] = await kit.call(cast.staff, "select rentals.apply_payment_credit($1, $2)::int as applied", [paymentId, march.id]);
    expect(applied.applied).toBe(50_000);
    expect((await kit.charges(leaseId)).find((charge) => charge.id === march.id)).toMatchObject({ paid: 50_000, status: "partial" });
    await expect(kit.call(cast.staff, "select rentals.apply_payment_credit($1, null)", [paymentId])).rejects.toThrow(/already applied or refunded/);
    await expect(kit.call(cast.caretaker, "select rentals.apply_payment_credit($1, null)", [paymentId])).rejects.toThrow(/Only office staff/);
  });

  it("rent is not voided by hand, and only office staff void anything", async () => {
    const { leaseId, feeId, tenant } = await leaseWithFee();
    const [rent] = await kit.charges(leaseId, "type = 'rent'");
    await expect(kit.call(cast.admin, "select rentals.void_charge($1, 'Free month')", [rent.id])).rejects.toThrow(/Rent follows the lease dates/);
    for (const actor of [tenant, cast.caretaker, cast.employee] as Actor[]) {
      await expect(kit.call(actor, "select rentals.void_charge($1, 'Please')", [feeId])).rejects.toThrow(/Only office staff can void a charge/);
    }
  });
});

describe("rule 18, completed: rent already paid for days after a new last day", () => {
  it("is voided, the money is applied again oldest first, and the rest stays on the payment (worked by hand)", async () => {
    const { leaseId, unit } = await kit.activeLease();
    // Pay everything except April: 6,016,129 − 500,000 = 5,516,129. March (1,000,000) is fully paid.
    const paymentId = await kit.pay(leaseId, 5_516_129);
    expect((await kit.charges(leaseId)).map((charge) => charge.status)).toEqual(["paid", "paid", "paid", "paid", "paid", "unpaid"]);

    // Notice: the last day becomes March 15.
    await kit.call(cast.staff, "select rentals.record_notice($1, null, '2027-03-15')", [leaseId]);
    // March 1–31 (paid) no longer fits: voided, its 1,000,000 released. April (unpaid) is voided.
    // New charge March 1–15: 1,000,000 × 15 / 31 = 483,870.97 → 483,871. The released money pays it.
    // Left on the payment: 1,000,000 − 483,871 = 516,129.
    const after = await kit.charges(leaseId);
    expect(after.map((charge) => [charge.type, charge.period_start, charge.amount, charge.paid, charge.status])).toEqual([
      ["rent", "2027-01-16", 516_129, 516_129, "paid"],
      ["advance", null, 1_000_000, 1_000_000, "paid"],
      ["deposit", null, 2_000_000, 2_000_000, "paid"],
      ["rent", "2027-02-01", 1_000_000, 1_000_000, "paid"],
      ["rent", "2027-03-01", 483_871, 483_871, "paid"],
    ]);
    const voided = await db.sql.query<{ period_start: string; amount: number; paid: number }>(
      "select period_start::text, amount_centavos::int as amount, paid_centavos::int as paid from rentals.charges where lease_id = $1 and status = 'void' order by period_start, amount_centavos",
      [leaseId],
    );
    expect(voided).toEqual([
      { period_start: "2027-03-01", amount: 1_000_000, paid: 0 },
      { period_start: "2027-04-01", amount: 500_000, paid: 0 },
    ]);
    expect(await kit.payment(paymentId)).toMatchObject({ amount: 5_516_129, applied: 5_000_000 });
    expect((await one<{ left: number }>("select rentals.payment_unapplied($1)::int as left", [paymentId])).left).toBe(516_129);
    // Money in equals money applied plus money held: 5,000,000 + 516,129 = 5,516,129.
    const lines = (await ledger(leaseId)).map((row) => [row.type, row.amount, row.direction]);
    expect(lines.filter(([type]) => type !== "deposit_received")).toEqual([
      ["payment", 5_516_129, "in"],
      ["void", 1_000_000, "none"],
    ]);
    // Step 15, rule 41: the part of that payment applied to the deposit charge is on the ledger as deposit held. It moves no new money.
    expect(lines.filter(([type]) => type === "deposit_received")).toEqual([["deposit_received", 2_000_000, "none"]]);
    expect(await one("select status, available_from::text from rentals.units where id = $1", [unit])).toEqual({ status: "notice", available_from: "2027-03-16" });

    // Running the rent job again changes nothing.
    const [added] = await kit.call("app_rentals", "select rentals.create_missing_rent_charges()::int as added");
    expect(added.added).toBe(0);
    expect(await kit.charges(leaseId)).toEqual(after);
  });

  it("an extension after a part month was paid still charges only the rest (rule 52 unchanged)", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    await kit.pay(leaseId, 6_016_129);
    const [request] = await kit.call(tenant, "select rentals.request_lease_change($1, 'extension', '2027-05-31', '') as id", [leaseId]);
    await kit.call(cast.staff, "select rentals.decide_lease_request($1, true, '')", [request.id]);
    // April 1–15 stays paid. April 16–30: 1,000,000 × 15 / 30 = 500,000. May: 1,000,000.
    const rent = await kit.charges(leaseId, "type = 'rent' and status <> 'void' and period_start >= '2027-04-01'");
    expect(rent.map((charge) => [charge.period_start, charge.amount, charge.status])).toEqual([
      ["2027-04-01", 500_000, "paid"],
      ["2027-04-16", 500_000, "unpaid"],
      ["2027-05-01", 1_000_000, "unpaid"],
    ]);
  });
});

describe("rule 39: late fees (worked by hand)", () => {
  const fees = (leaseId: string) =>
    db.sql.query<{ amount: number; due_date: string; status: string; description: string }>(
      "select amount_centavos::int as amount, due_date::text, status, description from rentals.charges where lease_id = $1 and type = 'late_fee' order by created_at, amount_centavos",
      [leaseId],
    );
  const run = (today: string) => kit.call<{ charge_id: string; lease_id: string; amount: number }>("app_rentals", "select charge_id, lease_id, amount_centavos::int as amount from rentals.add_late_fees($1)", [today]);

  it("2% of the rent charge, once, after the due date plus five grace days", async () => {
    const { leaseId } = await kit.activeLease();
    // January's rent, 516,129, is due Jan 16. Grace: 5 days. Jan 21 is still inside the grace days.
    expect((await run("2027-01-21")).filter((row) => row.lease_id === leaseId)).toEqual([]);
    // Jan 22: 516,129 × 2% = 10,322.58 → 10,323.
    const added = (await run("2027-01-22")).filter((row) => row.lease_id === leaseId);
    expect(added.map((row) => row.amount)).toEqual([10_323]);
    expect(await fees(leaseId)).toEqual([{ amount: 10_323, due_date: "2027-01-22", status: "unpaid", description: "Late fee for rent Jan 16, 2027 to Jan 31, 2027" }]);
    // Never twice for the same rent charge, however often the job runs.
    expect((await run("2027-01-22")).filter((row) => row.lease_id === leaseId)).toEqual([]);
    expect((await run("2027-01-30")).filter((row) => row.lease_id === leaseId)).toEqual([]);
    expect(await fees(leaseId)).toHaveLength(1);
  });

  it("a rent charge paid in full gets none; a part-paid one gets the fee on the whole charge", async () => {
    const paid = await kit.activeLease();
    const partial = await kit.activeLease();
    // Fully pay January, the advance, the deposit and February; pay half of February on the other lease.
    await kit.pay(paid.leaseId, 4_516_129);
    await kit.pay(partial.leaseId, 3_516_129 + 500_000);
    // February is due Feb 5; Feb 11 is past the grace days.
    const added = await run("2027-02-11");
    expect(added.filter((row) => row.lease_id === paid.leaseId)).toEqual([]);
    // 1,000,000 × 2% = 20,000.
    expect(added.filter((row) => row.lease_id === partial.leaseId).map((row) => row.amount)).toEqual([20_000]);
  });

  it("a fixed late fee from settings; a fee of zero adds nothing; a waived fee is not added again", async () => {
    await setSetting("late_fee_kind", "fixed");
    await setSetting("late_fee_fixed_centavos", 15_000);
    const fixed = await kit.activeLease();
    expect((await run("2027-01-22")).filter((row) => row.lease_id === fixed.leaseId).map((row) => row.amount)).toEqual([15_000]);

    await setSetting("late_fee_fixed_centavos", 0);
    const none = await kit.activeLease();
    expect((await run("2027-01-22")).filter((row) => row.lease_id === none.leaseId)).toEqual([]);

    await setSetting("late_fee_kind", "percent");
    await setSetting("late_fee_percent", 2.5);
    // 516,129 × 2.5% = 12,903.225 → 12,903.
    const [fee] = (await run("2027-01-22")).filter((row) => row.lease_id === none.leaseId);
    expect(fee.amount).toBe(12_903);
    await kit.call(cast.staff, "select rentals.void_charge($1, 'Waived this once')", [fee.charge_id]);
    expect((await run("2027-01-25")).filter((row) => row.lease_id === none.leaseId)).toEqual([]);
    await setSetting("late_fee_percent", 2);
  });

  it("the database refuses a second late fee for the same rent charge", async () => {
    const { leaseId } = await kit.activeLease();
    await run("2027-01-22");
    const [rent] = await kit.charges(leaseId, "type = 'rent'");
    await expect(
      db.sql.query("insert into rentals.charges (lease_id, type, amount_centavos, due_date, source_table, source_id) values ($1, 'late_fee', 1, current_date, 'charges', $2)", [leaseId, rent.id]),
    ).rejects.toThrow(/charges_one_late_fee_per_rent/);
  });

  it("the job tells each tenant once, and a second run adds and sends nothing (idempotency)", async () => {
    const { leaseId, tenant } = await kit.activeLease();
    const email = fakeEmail();
    const now = new Date("2027-01-22T02:00:00Z"); // Jan 22, 10:00 in Manila
    expect(await addLateFees(db.sql, now, { email: email.provider })).toBeGreaterThanOrEqual(1);
    const told = () => db.sql.query<{ body: string }>("select body from rentals.notifications where user_id = $1 and kind = 'charge.late_fee'", [tenant.id]);
    expect(await told()).toHaveLength(1);
    expect((await told())[0].body).toContain("₱103.23");
    expect(await addLateFees(db.sql, now, { email: email.provider })).toBe(0);
    expect(await told()).toHaveLength(1);
    expect(await fees(leaseId)).toHaveLength(1);
  });
});

describe("rule 40: reminders before, on and after the due date, each once per charge", () => {
  const due = async (leaseId: string, today: string) => {
    const ids = (await kit.charges(leaseId)).map((charge) => charge.id);
    const rows = await kit.call<{ charge_id: string; kind: string; balance: number }>("app_rentals", "select charge_id, kind, balance_centavos::int as balance from rentals.payment_reminders($1)", [today]);
    return rows.filter((row) => ids.includes(row.charge_id));
  };

  it("three days before, from the due date, and from three days after", async () => {
    const { leaseId } = await kit.activeLease();
    // Three charges are due Jan 16. Jan 12 is four days before: nothing yet.
    expect(await due(leaseId, "2027-01-12")).toEqual([]);
    expect((await due(leaseId, "2027-01-13")).map((row) => row.kind)).toEqual(["before", "before", "before"]);
    expect((await due(leaseId, "2027-01-15")).map((row) => row.kind)).toEqual(["before", "before", "before"]);
    expect((await due(leaseId, "2027-01-16")).map((row) => row.kind)).toEqual(["due", "due", "due"]);
    expect((await due(leaseId, "2027-01-18")).map((row) => row.kind)).toEqual(["due", "due", "due"]);
    expect((await due(leaseId, "2027-01-19")).map((row) => row.kind)).toEqual(["after", "after", "after"]);
    // A paid charge is not reminded about; a part-paid one is, for what is left.
    await kit.pay(leaseId, 516_129 + 400_000);
    const rows = await due(leaseId, "2027-01-19");
    expect(rows.map((row) => [row.kind, row.balance]).sort((a, b) => Number(a[1]) - Number(b[1]))).toEqual([["after", 600_000], ["after", 2_000_000]]);
  });

  it("the job sends each reminder once per charge, in the app and by email, however often it runs", async () => {
    const { tenant } = await kit.activeLease();
    const email = fakeEmail();
    const sent = () => db.sql.query<{ kind: string; dedupe_key: string }>("select kind, dedupe_key from rentals.notifications where user_id = $1 and kind like 'charge.reminder_%' order by kind, dedupe_key", [tenant.id]);
    const address = (await one<{ email: string }>("select email from rentals.profiles where id = $1", [tenant.id])).email;
    const mailed = () => email.sent.filter((message) => message.to === address).length;

    await sendPaymentReminders(db.sql, new Date("2027-01-13T03:00:00Z"), { email: email.provider });
    expect((await sent()).map((row) => row.kind)).toEqual(["charge.reminder_before", "charge.reminder_before", "charge.reminder_before"]);
    expect(mailed()).toBe(3);
    // The same day again, and the next day: still inside the "before" window, nothing new.
    await sendPaymentReminders(db.sql, new Date("2027-01-13T09:00:00Z"), { email: email.provider });
    await sendPaymentReminders(db.sql, new Date("2027-01-14T03:00:00Z"), { email: email.provider });
    expect(await sent()).toHaveLength(3);
    expect(mailed()).toBe(3);
    // On the due date and after it: one more each per charge, and no more than that.
    await sendPaymentReminders(db.sql, new Date("2027-01-16T03:00:00Z"), { email: email.provider });
    await sendPaymentReminders(db.sql, new Date("2027-01-19T03:00:00Z"), { email: email.provider });
    await sendPaymentReminders(db.sql, new Date("2027-01-20T03:00:00Z"), { email: email.provider });
    const kinds = (await sent()).map((row) => row.kind);
    expect(kinds.filter((kind) => kind === "charge.reminder_before")).toHaveLength(3);
    expect(kinds.filter((kind) => kind === "charge.reminder_due")).toHaveLength(3);
    expect(kinds.filter((kind) => kind === "charge.reminder_after")).toHaveLength(3);
    expect(mailed()).toBe(9);
  });

  it("with no email provider the reminder is in the app only, and is not marked as emailed", async () => {
    const { tenant } = await kit.activeLease();
    await sendPaymentReminders(db.sql, new Date("2027-01-13T03:00:00Z"), { email: fakeEmail({ configured: false }).provider });
    const rows = await db.sql.query<{ email_status: string }>("select email_status from rentals.notifications where user_id = $1 and kind = 'charge.reminder_before'", [tenant.id]);
    expect(rows.map((row) => row.email_status)).toEqual(["not_configured", "not_configured", "not_configured"]);
  });
});

describe("Row Level Security: payments, payment_allocations, receipts, ledger_entries", () => {
  let leaseId: string;
  let tenant: { id: string };
  let paymentId: string;

  beforeAll(async () => {
    ({ leaseId, tenant } = await kit.activeLease());
    paymentId = await kit.pay(leaseId, 700_000);
  });

  const count = async (actor: Actor, table: string, where: string, params: unknown[]) =>
    (await kit.call<{ n: number }>(actor, `select count(*)::int as n from rentals.${table} where ${where}`, params))[0].n;

  it("the tenant of the lease reads their own payment, what it paid for and its receipt, and no ledger", async () => {
    expect(await count(tenant, "payments", "id = $1", [paymentId])).toBe(1);
    expect(await count(tenant, "payment_allocations", "payment_id = $1", [paymentId])).toBe(2);
    expect(await count(tenant, "receipts", "payment_id = $1", [paymentId])).toBe(1);
    expect(await count(tenant, "ledger_entries", "true", [])).toBe(0);
    // Only their own: every payment they can see is on their lease.
    expect(await count(tenant, "payments", "lease_id is distinct from $1", [leaseId])).toBe(0);
    expect(await count(tenant, "receipts", "payment_id <> $1", [paymentId])).toBe(0);
  });

  it("another tenant, an employee and a caretaker read none of it", async () => {
    const other = await kit.person();
    for (const actor of [other, cast.tenant, cast.employee, cast.caretaker] as Actor[]) {
      for (const table of ["payments", "payment_allocations", "receipts", "ledger_entries"]) {
        expect(await count(actor, table, "true", []), table).toBe(0);
      }
    }
  });

  it("staff and admin read all of it", async () => {
    for (const actor of [cast.staff, cast.admin] as Actor[]) {
      expect(await count(actor, "payments", "id = $1", [paymentId])).toBe(1);
      expect(await count(actor, "payment_allocations", "payment_id = $1", [paymentId])).toBe(2);
      expect(await count(actor, "receipts", "payment_id = $1", [paymentId])).toBe(1);
      expect(await count(actor, "ledger_entries", "payment_id = $1", [paymentId])).toBe(1);
    }
  });

  it("a visitor has no access at all", async () => {
    for (const table of ["payments", "payment_allocations", "receipts", "ledger_entries"]) {
      await expect(count("anon", table, "true", []), table).rejects.toThrow(/permission denied/);
    }
  });

  it("no role writes any of the four tables directly", async () => {
    for (const actor of [tenant, cast.tenant, cast.employee, cast.caretaker, cast.staff, cast.admin] as Actor[]) {
      await expect(kit.call(actor, "insert into rentals.payments (lease_id, method, amount_centavos, status) values ($1, 'cash', 100, 'confirmed')", [leaseId])).rejects.toThrow(/permission denied/);
      await expect(kit.call(actor, "update rentals.payments set status = 'confirmed' where id = $1", [paymentId])).rejects.toThrow(/permission denied/);
      await expect(kit.call(actor, "delete from rentals.payments where id = $1", [paymentId])).rejects.toThrow(/permission denied/);
      await expect(kit.call(actor, "insert into rentals.payment_allocations (payment_id, charge_id, amount_centavos) select $1, id, 1 from rentals.charges limit 1", [paymentId])).rejects.toThrow(/permission denied/);
      await expect(kit.call(actor, "insert into rentals.receipts (payment_id, number, amount_centavos, method) values ($1, 1, 1, 'cash')", [paymentId])).rejects.toThrow(/permission denied/);
      await expect(kit.call(actor, "delete from rentals.receipts where payment_id = $1", [paymentId])).rejects.toThrow(/permission denied/);
      await expect(kit.call(actor, "delete from rentals.ledger_entries where payment_id = $1", [paymentId])).rejects.toThrow(/permission denied/);
    }
  });

  it("the rule functions that are for the system only cannot be run by a signed-in person", async () => {
    for (const actor of [tenant, cast.staff, cast.admin] as Actor[]) {
      for (const text of [
        "select rentals.payment_confirm($1)",
        "select rentals.payment_apply($1)",
        "select rentals.receipt_issue($1)",
        "select rentals.charge_recompute($1)",
        "select rentals.charge_void_release($1, 'x')",
        "select rentals.payment_unapplied($1)",
      ]) {
        await expect(kit.call(actor, text, [paymentId]), text).rejects.toThrow(/permission denied/);
      }
      await expect(kit.call(actor, "select * from rentals.add_late_fees(current_date)")).rejects.toThrow(/permission denied/);
      await expect(kit.call(actor, "select * from rentals.payment_reminders(current_date)")).rejects.toThrow(/permission denied/);
    }
  });
});

describe("billing settings (SPEC §11 items 6 and 9)", () => {
  it("reminder days are settings; where to send offline payments is a business detail tenants can read", async () => {
    const rows = await db.sql.query<{ key: string; value: unknown; is_public: boolean }>(
      "select key, value, is_public from rentals.settings where key in ('reminder_days_before', 'reminder_days_after', 'business_payment_instructions') order by key",
    );
    expect(rows).toEqual([
      { key: "business_payment_instructions", value: "", is_public: true },
      { key: "reminder_days_after", value: 3, is_public: false },
      { key: "reminder_days_before", value: 3, is_public: false },
    ]);
  });
});

