import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { alertLeasesEnding, createMissingRentCharges } from "@/lib/leases/jobs";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";
import { applyStatus, makeListedBed, makeListedUnit, makeProperty } from "../helpers/inventory";
import { fakeEmail } from "../helpers/people";

let db: TestDb;
let cast: Cast;
let property: string;
let serial = 0;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  property = await makeProperty(db, "Test Property A");
  await db.as(cast.admin, (run) => run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2)", [property, cast.caretaker.id]));
});
afterAll(() => db.close());

const call = (actor: Actor, text: string, params: unknown[] = []) => db.as(actor, (run) => run<Record<string, string>>(text, params));

/** A new made-up person with a login. */
async function person(): Promise<{ id: string }> {
  serial += 1;
  return { id: await db.createUser(`lease.person${serial}@example.test`, { meta: { full_name: `Test Tenant ${serial}` } }) };
}

const RENT = 1_000_000; // ₱10,000.00

/** A listed unit: rent ₱10,000, two months deposit, one month advance. */
const unitForRent = (fields: Record<string, unknown> = {}) =>
  makeListedUnit(db, property, { monthly_rent_centavos: RENT, deposit_months: 2, advance_months: 1, ...fields });

async function applyFor(who: Actor, listingId: string, months: number | null = 6) {
  const [row] = await call(who, "select rentals.submit_application($1, current_date + 10, $2, 1, '', null, true) as id", [listingId, months]);
  return row.id;
}

type Lease = {
  id: string; status: string; tenant_id: string; application_id: string; reservation_id: string | null; unit_id: string | null; bed_id: string | null;
  start_date: string; end_date: string; monthly_rent_centavos: string; due_day: number; deposit_centavos: string; advance_centavos: string;
  notice_date: string | null; end_reason: string;
};

const lease = async (id: string) =>
  (await db.sql.query<Lease>(
    `select id, status, tenant_id, application_id, reservation_id, unit_id, bed_id, start_date::text, end_date::text,
            monthly_rent_centavos::text, due_day, deposit_centavos::text, advance_centavos::text, notice_date::text, end_reason
     from rentals.leases where id = $1`,
    [id],
  ))[0];

/** Applies, has staff approve, and returns the draft lease that approval made (rule 13). */
async function draftLease(who: { id: string }, listingId: string) {
  const applicationId = await applyFor(who, listingId);
  await call(cast.staff, "select rentals.approve_application($1, '')", [applicationId]);
  const [row] = await db.sql.query<{ id: string }>("select id from rentals.leases where application_id = $1", [applicationId]);
  return { leaseId: row.id, applicationId };
}

const setTerms = (leaseId: string, start: string, end: string, options: { rent?: number; dueDay?: number; deposit?: number; advance?: number; actor?: Actor } = {}) =>
  call(options.actor ?? cast.staff, "select rentals.save_lease_terms($1, $2, $3, $4, $5, $6, $7)", [
    leaseId, start, end, options.rent ?? RENT, options.dueDay ?? 5, options.deposit ?? 2 * RENT, options.advance ?? RENT,
  ]);

/** An active lease from 2027-01-16 to 2027-04-15, rent ₱10,000 due on the 5th. */
async function activeLease(who?: { id: string }, start = "2027-01-16", end = "2027-04-15", options: Parameters<typeof setTerms>[3] = {}) {
  const tenant = who ?? (await person());
  const unit = await unitForRent();
  const made = await draftLease(tenant, unit);
  await setTerms(made.leaseId, start, end, options);
  await call(cast.staff, "select rentals.activate_lease($1)", [made.leaseId]);
  return { ...made, unit, tenant };
}

type Charge = { type: string; period_start: string | null; period_end: string | null; amount: number; due_date: string; status: string };

const charges = (leaseId: string, where = "status <> 'void'") =>
  db.sql.query<Charge>(
    `select type, period_start::text, period_end::text, amount_centavos::int as amount, due_date::text, status
     from rentals.charges where lease_id = $1 and ${where} order by type, coalesce(period_start, due_date), created_at`,
    [leaseId],
  );

const rent = (leaseId: string, where = "status <> 'void'") => charges(leaseId, `type = 'rent' and ${where}`);

const unitState = async (id: string) =>
  (await db.sql.query<{ status: string; available_from: string | null }>("select status, available_from::text from rentals.units where id = $1", [id]))[0];

const schedule = (start: string, end: string, rentCentavos: number, dueDay: number) =>
  db.sql.query<{ period_start: string; period_end: string; amount: number; due_date: string }>(
    "select period_start::text, period_end::text, amount_centavos::int as amount, due_date::text from rentals.rent_schedule($1, $2, $3, $4)",
    [start, end, rentCentavos, dueDay],
  );

describe("rule 15: the rent schedule, worked by hand", () => {
  it("one charge per calendar month; a first and a last part month are charged by the day", async () => {
    // January has 31 days: 16 to 31 is 16 days. 1,000,000 × 16 / 31 = 516,129.03 → 516,129.
    // April has 30 days: 1 to 15 is 15 days. 1,000,000 × 15 / 30 = 500,000.
    expect(await schedule("2027-01-16", "2027-04-15", RENT, 5)).toEqual([
      { period_start: "2027-01-16", period_end: "2027-01-31", amount: 516_129, due_date: "2027-01-16" },
      { period_start: "2027-02-01", period_end: "2027-02-28", amount: 1_000_000, due_date: "2027-02-05" },
      { period_start: "2027-03-01", period_end: "2027-03-31", amount: 1_000_000, due_date: "2027-03-05" },
      { period_start: "2027-04-01", period_end: "2027-04-15", amount: 500_000, due_date: "2027-04-05" },
    ]);
  });

  it("whole months cost the monthly rent whatever their length, across a year end", async () => {
    expect(await schedule("2027-12-01", "2028-02-29", RENT, 1)).toEqual([
      { period_start: "2027-12-01", period_end: "2027-12-31", amount: 1_000_000, due_date: "2027-12-01" },
      { period_start: "2028-01-01", period_end: "2028-01-31", amount: 1_000_000, due_date: "2028-01-01" },
      { period_start: "2028-02-01", period_end: "2028-02-29", amount: 1_000_000, due_date: "2028-02-01" },
    ]);
  });

  it("a term inside one month is one charge by the day, due inside the term", async () => {
    // March has 31 days: 10 to 20 is 11 days. 1,000,000 × 11 / 31 = 354,838.71 → 354,839.
    expect(await schedule("2027-03-10", "2027-03-20", RENT, 5)).toEqual([{ period_start: "2027-03-10", period_end: "2027-03-20", amount: 354_839, due_date: "2027-03-10" }]);
    expect(await schedule("2027-03-10", "2027-03-20", RENT, 25)).toEqual([{ period_start: "2027-03-10", period_end: "2027-03-20", amount: 354_839, due_date: "2027-03-20" }]);
    expect(await schedule("2027-03-10", "2027-03-20", RENT, 15)).toEqual([{ period_start: "2027-03-10", period_end: "2027-03-20", amount: 354_839, due_date: "2027-03-15" }]);
  });

  it("a leap February is divided by 29 days, and a due day past the end of a month means its last day", async () => {
    // February 2028 has 29 days: 15 to 29 is 15 days. 1,000,000 × 15 / 29 = 517,241.38 → 517,241.
    expect(await schedule("2028-02-15", "2028-03-31", RENT, 31)).toEqual([
      { period_start: "2028-02-15", period_end: "2028-02-29", amount: 517_241, due_date: "2028-02-29" },
      { period_start: "2028-03-01", period_end: "2028-03-31", amount: 1_000_000, due_date: "2028-03-31" },
    ]);
    expect((await schedule("2027-02-01", "2027-02-28", RENT, 31))[0].due_date).toBe("2027-02-28");
  });

  it("rounds to the centavo, half up", async () => {
    // 3 centavos × 15 / 30 = 1.5 → 2.   100 centavos × 1 / 31 = 3.23 → 3.
    expect((await schedule("2027-04-01", "2027-04-15", 3, 1))[0].amount).toBe(2);
    expect((await schedule("2027-01-31", "2027-01-31", 100, 1))[0].amount).toBe(3);
  });

  it("gives nothing for dates the wrong way round or no rent", async () => {
    expect(await schedule("2027-04-15", "2027-01-16", RENT, 5)).toEqual([]);
    expect(await schedule("2027-01-16", "2027-04-15", 0, 5)).toEqual([]);
  });
});

describe("rule 13: approving an application", () => {
  it("creates the tenant and one draft lease prefilled from the unit", async () => {
    const who = await person();
    const unit = await unitForRent();
    const { leaseId, applicationId } = await draftLease(who, unit);
    const row = await lease(leaseId);
    const [tenant] = await db.sql.query<{ id: string; legal_name: string }>("select id, legal_name from rentals.tenants where profile_id = $1", [who.id]);
    expect(tenant.legal_name).toMatch(/^Test Tenant/);
    expect(row).toMatchObject({
      status: "draft", tenant_id: tenant.id, application_id: applicationId, unit_id: unit, bed_id: null,
      monthly_rent_centavos: "1000000", deposit_centavos: "2000000", advance_centavos: "1000000",
    });
    const [dates] = await db.sql.query<{ ok: boolean }>(
      "select (start_date = current_date + 10 and end_date = (current_date + 10 + interval '6 months' - interval '1 day')::date and due_day = extract(day from current_date + 10)) as ok from rentals.leases where id = $1",
      [leaseId],
    );
    expect(dates.ok).toBe(true);
    // A draft lease changes nothing about the place and bills nothing.
    expect((await unitState(unit)).status).toBe("available");
    expect(await charges(leaseId)).toEqual([]);
  });

  it("a second approval for the same person reuses their tenant row; a bed's lease is prefilled from the bed", async () => {
    const who = await person();
    const first = await draftLease(who, await unitForRent());
    const bed = await makeListedBed(db, property, { monthly_rent_centavos: 400_000, deposit_months: 1, advance_months: 1 });
    const second = await draftLease(who, bed.bedId);
    expect((await db.sql.query("select 1 from rentals.tenants where profile_id = $1", [who.id])).length).toBe(1);
    expect((await lease(first.leaseId)).tenant_id).toBe((await lease(second.leaseId)).tenant_id);
    expect(await lease(second.leaseId)).toMatchObject({ unit_id: null, bed_id: bed.bedId, monthly_rent_centavos: "400000", deposit_centavos: "400000", advance_centavos: "400000" });
  });

  it("an application has one draft or active lease, held by an index", async () => {
    const { applicationId, leaseId } = await draftLease(await person(), await unitForRent());
    const row = await lease(leaseId);
    await expect(
      db.sql.query("insert into rentals.leases (unit_id, status, tenant_id, application_id) values ($1, 'draft', $2, $3)", [row.unit_id, row.tenant_id, applicationId]),
    ).rejects.toThrow(/leases_one_per_application/);
  });
});

describe("draft leases", () => {
  it("office staff set the terms of a draft; nobody else does", async () => {
    const who = await person();
    const { leaseId } = await draftLease(who, await unitForRent());
    for (const actor of [who, cast.employee, cast.caretaker]) {
      await expect(setTerms(leaseId, "2027-01-16", "2027-04-15", { actor })).rejects.toThrow(/Only office staff/);
    }
    await expect(setTerms(leaseId, "2027-01-16", "2027-04-15", { actor: "anon" })).rejects.toThrow(/permission denied/);
    await setTerms(leaseId, "2027-01-16", "2027-04-15", { rent: 1_200_000, dueDay: 10, deposit: 500_000, advance: 0 });
    expect(await lease(leaseId)).toMatchObject({
      start_date: "2027-01-16", end_date: "2027-04-15", monthly_rent_centavos: "1200000", due_day: 10, deposit_centavos: "500000", advance_centavos: "0",
    });
  });

  it("refuses dates the wrong way round, no rent, a due day that is not a day, and negative amounts", async () => {
    const { leaseId } = await draftLease(await person(), await unitForRent());
    await expect(setTerms(leaseId, "2027-04-15", "2027-01-16")).rejects.toThrow(/end date on or after/);
    await expect(setTerms(leaseId, "2027-01-16", "2027-04-15", { rent: 0 })).rejects.toThrow(/monthly rent/);
    await expect(setTerms(leaseId, "2027-01-16", "2027-04-15", { dueDay: 32 })).rejects.toThrow(/1 to 31/);
    await expect(setTerms(leaseId, "2027-01-16", "2027-04-15", { deposit: -1 })).rejects.toThrow(/deposit and the advance/);
  });

  it("the contract goes in the tenant's folder of the private bucket", async () => {
    const who = await person();
    const { leaseId } = await draftLease(who, await unitForRent());
    const path = `${who.id}/contracts/${randomUUID()}.pdf`;
    await expect(call(cast.staff, "select rentals.set_lease_contract($1, $2)", [leaseId, `${cast.staff.id}/contracts/${randomUUID()}.pdf`])).rejects.toThrow(/could not be attached/);
    await expect(call(who, "select rentals.set_lease_contract($1, $2)", [leaseId, path])).rejects.toThrow(/Only office staff/);
    await call(cast.staff, "select rentals.set_lease_contract($1, $2)", [leaseId, path]);
    expect((await db.sql.query<{ contract_path: string }>("select contract_path from rentals.leases where id = $1", [leaseId]))[0].contract_path).toBe(path);
  });

  it("a draft can be cancelled with a reason; an active lease cannot", async () => {
    const { leaseId } = await draftLease(await person(), await unitForRent());
    await expect(call(cast.staff, "select rentals.cancel_lease($1, $2)", [leaseId, ""])).rejects.toThrow(/Give a reason/);
    await call(cast.staff, "select rentals.cancel_lease($1, $2)", [leaseId, "The applicant changed their mind"]);
    expect(await lease(leaseId)).toMatchObject({ status: "cancelled", end_reason: "The applicant changed their mind" });
    const active = await activeLease();
    await expect(call(cast.staff, "select rentals.cancel_lease($1, $2)", [active.leaseId, "Not allowed"])).rejects.toThrow(/Only a draft lease/);
  });
});

describe("rule 14: activating a lease", () => {
  it("in one step: the unit is occupied, and the deposit, advance and rent charges exist, to the centavo", async () => {
    const { leaseId, unit } = await activeLease();
    expect((await lease(leaseId)).status).toBe("active");
    expect((await unitState(unit)).status).toBe("occupied");
    expect(await charges(leaseId)).toEqual([
      { type: "advance", period_start: null, period_end: null, amount: 1_000_000, due_date: "2027-01-16", status: "unpaid" },
      { type: "deposit", period_start: null, period_end: null, amount: 2_000_000, due_date: "2027-01-16", status: "unpaid" },
      { type: "rent", period_start: "2027-01-16", period_end: "2027-01-31", amount: 516_129, due_date: "2027-01-16", status: "unpaid" },
      { type: "rent", period_start: "2027-02-01", period_end: "2027-02-28", amount: 1_000_000, due_date: "2027-02-05", status: "unpaid" },
      { type: "rent", period_start: "2027-03-01", period_end: "2027-03-31", amount: 1_000_000, due_date: "2027-03-05", status: "unpaid" },
      { type: "rent", period_start: "2027-04-01", period_end: "2027-04-15", amount: 500_000, due_date: "2027-04-05", status: "unpaid" },
    ]);
    const [{ total }] = await db.sql.query<{ total: number }>("select sum(amount_centavos)::int as total from rentals.charges where lease_id = $1", [leaseId]);
    expect(total).toBe(6_016_129);
    const audit = await db.sql.query("select 1 from rentals.audit_log where action = 'lease.activated' and record_id = $1", [leaseId]);
    expect(audit.length).toBe(1);
  });

  it("no deposit or advance charge is made when the amount is zero", async () => {
    const { leaseId } = await activeLease(undefined, "2027-02-01", "2027-02-28", { deposit: 0, advance: 0 });
    expect((await charges(leaseId)).map((charge) => charge.type)).toEqual(["rent"]);
  });

  it("the tenant's hold is marked converted and the inquiry it came from is won (rules 8, 51)", async () => {
    const who = await person();
    const unit = await unitForRent();
    const [{ id: inquiryId }] = await call(who, "select rentals.submit_inquiry($1, $2, $3, $4, $5, $6) as id", [unit, "Test Tenant", "0917 555 0199", "", "Is it still free?", true]);
    const { leaseId, applicationId } = await draftLease(who, unit);
    const [{ id: holdId }] = await call(cast.staff, "select rentals.place_hold($1, 3, '') as id", [applicationId]);
    expect((await unitState(unit)).status).toBe("reserved");
    await call(cast.staff, "select rentals.activate_lease($1)", [leaseId]);
    expect((await db.sql.query<{ status: string }>("select status from rentals.reservations where id = $1", [holdId]))[0].status).toBe("converted");
    expect((await lease(leaseId)).reservation_id).toBe(holdId);
    expect((await unitState(unit)).status).toBe("occupied");
    expect((await db.sql.query<{ status: string }>("select status from rentals.inquiries where id = $1", [inquiryId]))[0].status).toBe("won");
    const events = await db.sql.query<{ event: string }>("select event from rentals.booking_events where reservation_id = $1 order by created_at, event", [holdId]);
    expect(events.map((row) => row.event)).toEqual(["created", "converted"]);
  });

  it("is refused while another lease is active on the same unit, and nothing is changed", async () => {
    const unit = await unitForRent();
    const first = await draftLease(await person(), unit);
    const second = await draftLease(await person(), unit);
    await call(cast.staff, "select rentals.activate_lease($1)", [first.leaseId]);
    await expect(call(cast.staff, "select rentals.activate_lease($1)", [second.leaseId])).rejects.toThrow(/Another lease is active/);
    expect((await lease(second.leaseId)).status).toBe("draft");
    expect(await charges(second.leaseId)).toEqual([]);
    // Rule 7: the index holds it too, whatever the function checks.
    await expect(db.sql.query("update rentals.leases set status = 'active' where id = $1", [second.leaseId])).rejects.toThrow(/leases_one_active_per_unit/);
  });

  it("is refused while the place is held for someone else, or is not available", async () => {
    const unit = await unitForRent();
    const mine = await draftLease(await person(), unit);
    const theirs = await applyFor(await person(), unit);
    await call(cast.staff, "select rentals.place_hold($1, 3, '')", [theirs]);
    await expect(call(cast.staff, "select rentals.activate_lease($1)", [mine.leaseId])).rejects.toThrow(/held for someone else/);

    const closed = await unitForRent();
    const other = await draftLease(await person(), closed);
    await applyStatus(db, { unitId: closed }, "maintenance");
    await expect(call(cast.staff, "select rentals.activate_lease($1)", [other.leaseId])).rejects.toThrow(/not available/);
    expect((await unitState(closed)).status).toBe("maintenance");
  });

  it("is refused until the terms are complete, and for anyone but office staff", async () => {
    const who = await person();
    const { leaseId } = await draftLease(who, await unitForRent());
    await db.sql.query("update rentals.leases set due_day = null where id = $1", [leaseId]);
    await expect(call(cast.staff, "select rentals.activate_lease($1)", [leaseId])).rejects.toThrow(/Fill in/);
    await setTerms(leaseId, "2027-01-16", "2027-04-15");
    for (const actor of [who, cast.employee, cast.caretaker]) {
      await expect(call(actor, "select rentals.activate_lease($1)", [leaseId])).rejects.toThrow(/Only office staff/);
    }
    await call(cast.admin, "select rentals.activate_lease($1)", [leaseId]);
    await expect(call(cast.admin, "select rentals.activate_lease($1)", [leaseId])).rejects.toThrow(/Only a draft lease/);
  });
});

describe("rule 15: the scheduled job creates rent charges that are missing", () => {
  it("adds nothing when every charge exists, creates one that is missing, and is safe to run twice", async () => {
    const { leaseId } = await activeLease();
    expect(await createMissingRentCharges(db.sql)).toBe(0);
    // A charge that was voided by a rule leaves its month without one.
    await db.sql.tx(async (sql) => {
      await sql.query("select set_config('rentals.charge_rule', 'on', true)");
      await sql.query("update rentals.charges set status = 'void' where lease_id = $1 and type = 'rent' and period_start = '2027-03-01'", [leaseId]);
    });
    expect((await rent(leaseId)).length).toBe(3);
    expect(await createMissingRentCharges(db.sql)).toBe(1);
    expect(await createMissingRentCharges(db.sql)).toBe(0);
    expect((await rent(leaseId)).map((charge) => [charge.period_start, charge.amount])).toEqual([
      ["2027-01-16", 516_129], ["2027-02-01", 1_000_000], ["2027-03-01", 1_000_000], ["2027-04-01", 500_000],
    ]);
  });

  it("one rent charge per lease and period, held by an index; only the server's own role runs the job", async () => {
    const { leaseId } = await activeLease();
    await expect(
      db.sql.query("insert into rentals.charges (lease_id, type, period_start, period_end, amount_centavos, due_date) values ($1, 'rent', '2027-02-01', '2027-02-28', 1, '2027-02-05')", [leaseId]),
    ).rejects.toThrow(/charges_one_rent_per_period/);
    for (const actor of ["anon", cast.tenant, cast.staff, cast.admin] as Actor[]) {
      await expect(call(actor, "select rentals.create_missing_rent_charges()")).rejects.toThrow(/permission denied/);
    }
  });
});

describe("rule 16: a charge's status is never set by hand", () => {
  it("no role updates, inserts or deletes a charge", async () => {
    const { leaseId, tenant } = await activeLease();
    for (const actor of [tenant, cast.caretaker, cast.staff, cast.admin]) {
      await expect(call(actor, "update rentals.charges set status = 'paid' where lease_id = $1", [leaseId])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "insert into rentals.charges (lease_id, type, amount_centavos, due_date) values ($1, 'other', 100, current_date)", [leaseId])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.charges where lease_id = $1", [leaseId])).rejects.toThrow(/permission denied/);
    }
  });

  it("even the server's own connection cannot set a status outside a rule, edit an amount, revive a void charge or delete one", async () => {
    const { leaseId } = await activeLease();
    await expect(db.sql.query("update rentals.charges set status = 'paid' where lease_id = $1", [leaseId])).rejects.toThrow(/never set by hand/);
    await expect(db.sql.query("update rentals.charges set amount_centavos = 1 where lease_id = $1", [leaseId])).rejects.toThrow(/is not edited/);
    await expect(db.sql.query("update rentals.charges set due_date = '2030-01-01' where lease_id = $1", [leaseId])).rejects.toThrow(/is not edited/);
    await expect(db.sql.query("delete from rentals.charges where lease_id = $1", [leaseId])).rejects.toThrow();
    await expect(db.sql.query("insert into rentals.charges (lease_id, type, amount_centavos, due_date, status) values ($1, 'other', 100, current_date, 'paid')", [leaseId])).rejects.toThrow(/starts unpaid/);
    await db.sql.tx(async (sql) => {
      await sql.query("select set_config('rentals.charge_rule', 'on', true)");
      await sql.query("update rentals.charges set status = 'void' where lease_id = $1 and type = 'deposit'", [leaseId]);
    });
    await expect(
      db.sql.tx(async (sql) => {
        await sql.query("select set_config('rentals.charge_rule', 'on', true)");
        await sql.query("update rentals.charges set status = 'unpaid' where lease_id = $1 and type = 'deposit'", [leaseId]);
      }),
    ).rejects.toThrow(/stays void/);
  });
});

describe("rule 17: after activation the terms do not change in place", () => {
  it("staff cannot change rent, dates or deposit of an active lease", async () => {
    const { leaseId } = await activeLease();
    await expect(setTerms(leaseId, "2027-01-16", "2027-06-30", { rent: 900_000 })).rejects.toThrow(/do not change/);
    expect(await lease(leaseId)).toMatchObject({ end_date: "2027-04-15", monthly_rent_centavos: "1000000" });
  });

  it("the table itself refuses it, for any connection", async () => {
    const { leaseId, unit } = await activeLease();
    for (const change of ["monthly_rent_centavos = 1", "start_date = '2027-01-01'", "due_day = 9", "deposit_centavos = 0", "advance_centavos = 0", "tenant_id = null"]) {
      await expect(db.sql.query(`update rentals.leases set ${change} where id = $1`, [leaseId]), change).rejects.toThrow(/do not change/);
    }
    await expect(db.sql.query("update rentals.leases set end_date = '2028-01-01' where id = $1", [leaseId])).rejects.toThrow(/only through notice/);
    await expect(db.sql.query("update rentals.leases set notice_date = '2027-01-01' where id = $1", [leaseId])).rejects.toThrow(/only through notice/);
    const other = await unitForRent();
    await expect(db.sql.query("update rentals.leases set unit_id = $2 where id = $1", [leaseId, other])).rejects.toThrow(/cannot be moved/);
    expect((await lease(leaseId)).unit_id).toBe(unit);
    await expect(db.sql.query("update rentals.leases set status = 'draft' where id = $1", [leaseId])).rejects.toThrow(/from draft to active/);
  });
});

describe("rule 18: notice to vacate", () => {
  it("sets the notice and end dates, the unit to notice with the day after as available_from, and voids rent after the end date", async () => {
    const { leaseId, unit } = await activeLease();
    await call(cast.staff, "select rentals.record_notice($1, $2, $3)", [leaseId, "2026-12-01", "2027-03-10"]);
    expect(await lease(leaseId)).toMatchObject({ status: "active", notice_date: "2026-12-01", end_date: "2027-03-10" });
    expect(await unitState(unit)).toEqual({ status: "notice", available_from: "2027-03-11" });
    // March has 31 days: 1 to 10 is 10 days. 1,000,000 × 10 / 31 = 322,580.65 → 322,581.
    expect(await rent(leaseId)).toEqual([
      { type: "rent", period_start: "2027-01-16", period_end: "2027-01-31", amount: 516_129, due_date: "2027-01-16", status: "unpaid" },
      { type: "rent", period_start: "2027-02-01", period_end: "2027-02-28", amount: 1_000_000, due_date: "2027-02-05", status: "unpaid" },
      { type: "rent", period_start: "2027-03-01", period_end: "2027-03-10", amount: 322_581, due_date: "2027-03-05", status: "unpaid" },
    ]);
    expect((await rent(leaseId, "status = 'void'")).map((charge) => [charge.period_start, charge.period_end, charge.amount])).toEqual([
      ["2027-03-01", "2027-03-31", 1_000_000],
      ["2027-04-01", "2027-04-15", 500_000],
    ]);
    // The deposit and the advance are not rent: they stay.
    expect((await charges(leaseId, "type <> 'rent' and status = 'unpaid'")).length).toBe(2);
    // Running the job afterwards brings nothing back.
    expect(await createMissingRentCharges(db.sql)).toBe(0);
  });

  it("an end date on the last day of a month leaves that month whole and voids the rest", async () => {
    const { leaseId } = await activeLease();
    await call(cast.staff, "select rentals.record_notice($1, $2, $3)", [leaseId, "2026-12-01", "2027-02-28"]);
    expect((await rent(leaseId)).map((charge) => [charge.period_start, charge.amount])).toEqual([["2027-01-16", 516_129], ["2027-02-01", 1_000_000]]);
  });

  it("refuses a notice date in the future, a last day before the notice or after the lease's end, and anyone but office staff", async () => {
    const { leaseId, tenant } = await activeLease();
    await expect(call(cast.staff, "select rentals.record_notice($1, current_date + 400, $2)", [leaseId, "2027-03-10"])).rejects.toThrow(/cannot be in the future/);
    await expect(call(cast.staff, "select rentals.record_notice($1, $2, $3)", [leaseId, "2026-12-01", "2026-11-01"])).rejects.toThrow(/on or after the notice date/);
    await expect(call(cast.staff, "select rentals.record_notice($1, $2, $3)", [leaseId, "2026-12-01", "2027-05-01"])).rejects.toThrow(/extension request/);
    for (const actor of [tenant, cast.caretaker, cast.employee]) {
      await expect(call(actor, "select rentals.record_notice($1, $2, $3)", [leaseId, "2026-12-01", "2027-03-10"])).rejects.toThrow(/Only office staff/);
    }
    const draft = await draftLease(await person(), await unitForRent());
    await expect(call(cast.staff, "select rentals.record_notice($1, $2, $3)", [draft.leaseId, "2026-12-01", "2027-03-10"])).rejects.toThrow(/only on an active lease/);
  });
});

describe("rule 19: ending a lease", () => {
  /** A lease that started 60 days ago and whose last day was yesterday. */
  async function finishedLease() {
    const tenant = await person();
    const unit = await unitForRent();
    const made = await draftLease(tenant, unit);
    await call(cast.staff, "select rentals.save_lease_terms($1, current_date - 60, current_date - 1, $2, 5, 0, 0)", [made.leaseId, RENT]);
    await call(cast.staff, "select rentals.activate_lease($1)", [made.leaseId]);
    return { ...made, unit, tenant };
  }

  /** Step 15: fills in and completes the move-out checklist, as office staff. */
  async function completeMoveOut(leaseId: string) {
    const [{ id }] = await call(cast.staff, "select rentals.start_move_out($1) as id", [leaseId]);
    for (const item of await db.sql.query<{ id: string }>("select id from rentals.inspection_items where inspection_id = $1", [id])) {
      await call(cast.staff, "select rentals.save_inspection_item($1, 'good', '', $2)", [item.id, [`${cast.staff.id}/checklists/${randomUUID()}.jpg`]]);
    }
    await call(cast.staff, "select rentals.complete_inspection($1)", [id]);
  }

  it("ends the lease, voids future unpaid charges and returns the unit to available", async () => {
    const { leaseId, unit } = await finishedLease();
    await completeMoveOut(leaseId);
    // A charge for something still to come, as a later step would make it.
    await db.sql.query("insert into rentals.charges (lease_id, type, amount_centavos, due_date, description) values ($1, 'other', 50000, current_date + 20, 'Test charge')", [leaseId]);
    const before = (await rent(leaseId)).length;
    await call(cast.staff, "select rentals.end_lease($1, $2)", [leaseId, "Moved out"]);
    expect(await lease(leaseId)).toMatchObject({ status: "ended", end_reason: "Moved out" });
    expect((await unitState(unit)).status).toBe("available");
    expect((await charges(leaseId, "type = 'other'"))[0].status).toBe("void");
    // Rent for the time lived there is still owed.
    expect((await rent(leaseId, "status = 'unpaid'")).length).toBe(before);
    await expect(call(cast.staff, "select rentals.end_lease($1, $2)", [leaseId, ""])).rejects.toThrow(/Only an active lease/);
    expect((await db.sql.query("select 1 from rentals.audit_log where action = 'lease.ended' and record_id = $1", [leaseId])).length).toBe(1);
  });

  it("a lease is not ended until its move-out checklist is completed; then it can be, also before its last day", async () => {
    const tenant = await person();
    const unit = await unitForRent();
    const { leaseId } = await draftLease(tenant, unit);
    await call(cast.staff, "select rentals.save_lease_terms($1, current_date - 40, current_date + 200, $2, 5, 0, 0)", [leaseId, RENT]);
    await call(cast.staff, "select rentals.activate_lease($1)", [leaseId]);
    await expect(call(cast.staff, "select rentals.end_lease($1, $2)", [leaseId, ""])).rejects.toThrow(/after its move-out checklist is completed/);
    await call(cast.staff, "select rentals.record_notice($1, current_date - 5, current_date)", [leaseId]);
    expect((await unitState(unit)).status).toBe("notice");
    // A checklist that is started but not completed is not enough.
    await call(cast.staff, "select rentals.start_move_out($1)", [leaseId]);
    await expect(call(cast.staff, "select rentals.end_lease($1, $2)", [leaseId, ""])).rejects.toThrow(/after its move-out checklist is completed/);
    await completeMoveOut(leaseId);
    await call(cast.staff, "select rentals.end_lease($1, $2)", [leaseId, ""]);
    expect((await unitState(unit)).status).toBe("available");
    // Nothing is billed past the last day.
    const [{ late }] = await db.sql.query<{ late: number }>("select count(*)::int as late from rentals.charges where lease_id = $1 and status <> 'void' and period_end > current_date", [leaseId]);
    expect(late).toBe(0);
  });

  it("only office staff end a lease", async () => {
    const { leaseId, tenant } = await finishedLease();
    for (const actor of [tenant, cast.caretaker, cast.employee]) {
      await expect(call(actor, "select rentals.end_lease($1, $2)", [leaseId, ""])).rejects.toThrow(/Only office staff/);
    }
  });
});

describe("rule 52: lease requests", () => {
  const ask = (actor: Actor, leaseId: string, type: string, date: string, reason = "A test reason") =>
    call(actor, `select rentals.request_lease_change($1, $2, ${date}, $3) as id`, [leaseId, type, reason]).then((rows) => rows[0].id);
  const decide = (actor: Actor, requestId: string, approve: boolean, note = "") =>
    call(actor, "select rentals.decide_lease_request($1, $2, $3)", [requestId, approve, note]);
  const request = async (id: string) =>
    (await db.sql.query<{ status: string; decision_note: string; fee: number; decided_by: string | null }>(
      "select status, decision_note, fee_centavos::int as fee, decided_by from rentals.lease_requests where id = $1", [id],
    ))[0];
  const setFee = (key: string, centavos: number) => db.sql.query("update rentals.settings set value = to_jsonb($2::bigint) where key = $1", [key, centavos]);

  it("an approved extension moves the end date and adds rent charges; the last part month becomes whole", async () => {
    const { leaseId, tenant } = await activeLease();
    const id = await ask(tenant, leaseId, "extension", "'2027-05-20'");
    expect(await request(id)).toMatchObject({ status: "pending" });
    expect((await lease(leaseId)).end_date).toBe("2027-04-15");
    await decide(cast.staff, id, true, "Glad to have you stay");
    expect(await request(id)).toMatchObject({ status: "approved", decision_note: "Glad to have you stay", fee: 0, decided_by: cast.staff.id });
    expect((await lease(leaseId)).end_date).toBe("2027-05-20");
    // May has 31 days: 1 to 20 is 20 days. 1,000,000 × 20 / 31 = 645,161.29 → 645,161.
    expect((await rent(leaseId)).map((charge) => [charge.period_start, charge.period_end, charge.amount, charge.due_date])).toEqual([
      ["2027-01-16", "2027-01-31", 516_129, "2027-01-16"],
      ["2027-02-01", "2027-02-28", 1_000_000, "2027-02-05"],
      ["2027-03-01", "2027-03-31", 1_000_000, "2027-03-05"],
      ["2027-04-01", "2027-04-30", 1_000_000, "2027-04-05"],
      ["2027-05-01", "2027-05-20", 645_161, "2027-05-05"],
    ]);
    expect((await rent(leaseId, "status = 'void'")).map((charge) => [charge.period_start, charge.amount])).toEqual([["2027-04-01", 500_000]]);
  });

  it("when the last part month already has payments, an extension charges only the rest of that month", async () => {
    const { leaseId, tenant } = await activeLease();
    // As build step 10 will do when a payment arrives.
    await db.sql.tx(async (sql) => {
      await sql.query("select set_config('rentals.charge_rule', 'on', true)");
      await sql.query("update rentals.charges set status = 'paid' where lease_id = $1 and type = 'rent' and period_start = '2027-04-01'", [leaseId]);
    });
    await decide(cast.staff, await ask(tenant, leaseId, "extension", "'2027-04-30'"), true);
    // April 16 to 30 is 15 of 30 days: 500,000, due on its first day because the 5th has passed.
    expect((await rent(leaseId, "period_start >= '2027-04-01' and status <> 'void'")).map((charge) => [charge.period_start, charge.period_end, charge.amount, charge.due_date, charge.status])).toEqual([
      ["2027-04-01", "2027-04-15", 500_000, "2027-04-05", "paid"],
      ["2027-04-16", "2027-04-30", 500_000, "2027-04-16", "unpaid"],
    ]);
    expect(await createMissingRentCharges(db.sql)).toBe(0);
    expect((await rent(leaseId)).length).toBe(5);
  });

  it("an approved early move-out sets the end date and applies rule 18", async () => {
    const tenant = await person();
    const unit = await unitForRent();
    const { leaseId } = await draftLease(tenant, unit);
    await call(cast.staff, "select rentals.save_lease_terms($1, current_date - 10, current_date + 300, $2, 5, 0, 0)", [leaseId, RENT]);
    await call(cast.staff, "select rentals.activate_lease($1)", [leaseId]);
    await expect(ask(tenant, leaseId, "early_move_out", "current_date + 5")).rejects.toThrow(/needs 30 days of notice/);
    await expect(ask(tenant, leaseId, "early_move_out", "current_date + 300")).rejects.toThrow(/before the current one/);
    const id = await ask(tenant, leaseId, "early_move_out", "current_date + 45");
    await decide(cast.admin, id, true);
    const [row] = await db.sql.query<{ ok: boolean }>("select (end_date = current_date + 45 and notice_date = rentals.manila_today()) as ok from rentals.leases where id = $1", [leaseId]);
    expect(row.ok).toBe(true);
    const state = await db.sql.query<{ ok: boolean }>("select (status = 'notice' and available_from = current_date + 46) as ok from rentals.units where id = $1", [unit]);
    expect(state[0].ok).toBe(true);
    const [{ late }] = await db.sql.query<{ late: number }>("select count(*)::int as late from rentals.charges where lease_id = $1 and status <> 'void' and period_end > current_date + 45", [leaseId]);
    expect(late).toBe(0);
    // What is billed is exactly the schedule of the shorter term.
    const [{ same }] = await db.sql.query<{ same: boolean }>(
      `select (select coalesce(sum(amount_centavos), 0) from rentals.charges where lease_id = $1 and type = 'rent' and status <> 'void')
            = (select sum(amount_centavos) from rentals.rent_schedule(current_date - 10, current_date + 45, $2, 5)) as same`,
      [leaseId, RENT],
    );
    expect(same).toBe(true);
  });

  it("fees for either come from settings, as one charge linked to the request", async () => {
    await setFee("extension_fee_centavos", 150_000);
    await setFee("early_move_out_fee_centavos", 250_000);
    try {
      const a = await activeLease();
      const extension = await ask(a.tenant, a.leaseId, "extension", "'2027-06-30'");
      await decide(cast.staff, extension, true);
      expect((await request(extension)).fee).toBe(150_000);
      const fees = await db.sql.query<{ amount: number; description: string; source_table: string; source_id: string }>(
        "select amount_centavos::int as amount, description, source_table, source_id from rentals.charges where lease_id = $1 and type = 'other'", [a.leaseId],
      );
      expect(fees).toEqual([{ amount: 150_000, description: "Lease extension fee", source_table: "lease_requests", source_id: extension }]);

      const b = await activeLease();
      // Staff enter a request the tenant made in person; the notice period is theirs to waive.
      const early = await ask(cast.staff, b.leaseId, "early_move_out", "'2027-03-10'");
      await decide(cast.staff, early, true);
      const [fee] = await db.sql.query<{ amount: number; description: string }>("select amount_centavos::int as amount, description from rentals.charges where lease_id = $1 and type = 'other'", [b.leaseId]);
      expect(fee).toEqual({ amount: 250_000, description: "Early move-out fee" });
    } finally {
      await setFee("extension_fee_centavos", 0);
      await setFee("early_move_out_fee_centavos", 0);
    }
  });

  it("declining needs a reason and changes nothing about the lease; a decided request is not decided again", async () => {
    const { leaseId, tenant } = await activeLease();
    const id = await ask(tenant, leaseId, "extension", "'2027-05-20'");
    await expect(decide(cast.staff, id, false, "")).rejects.toThrow(/Give a reason/);
    await decide(cast.staff, id, false, "The unit is promised to someone else");
    expect(await request(id)).toMatchObject({ status: "declined", decision_note: "The unit is promised to someone else" });
    expect((await lease(leaseId)).end_date).toBe("2027-04-15");
    expect((await rent(leaseId)).length).toBe(4);
    await expect(decide(cast.staff, id, true)).rejects.toThrow(/already decided/);
  });

  it("one request of a kind waits at a time; only the lease's tenant or office staff ask, and only staff decide", async () => {
    const { leaseId, tenant } = await activeLease();
    const stranger = await person();
    await expect(ask(stranger, leaseId, "extension", "'2027-05-20'")).rejects.toThrow(/could not be found/);
    await expect(ask(cast.caretaker, leaseId, "extension", "'2027-05-20'")).rejects.toThrow(/could not be found/);
    await expect(ask("anon", leaseId, "extension", "'2027-05-20'")).rejects.toThrow(/permission denied/);
    await expect(ask(tenant, leaseId, "extension", "'2027-04-15'")).rejects.toThrow(/after the current one/);
    await expect(ask(tenant, leaseId, "holiday", "'2027-05-20'")).rejects.toThrow(/extension or an early move-out/);
    const id = await ask(tenant, leaseId, "extension", "'2027-05-20'");
    await expect(ask(tenant, leaseId, "extension", "'2027-06-20'")).rejects.toThrow(/already waiting/);
    for (const actor of [tenant, stranger, cast.caretaker, cast.employee]) {
      await expect(decide(actor, id, true)).rejects.toThrow(/Only office staff/);
    }
    const draft = await draftLease(await person(), await unitForRent());
    await expect(ask(cast.staff, draft.leaseId, "extension", "'2028-01-01'")).rejects.toThrow(/only on an active lease/);
  });
});

describe("the lease-ending alert (SPEC §8.3, job 7)", () => {
  it("tells the office and the tenant once about a lease ending within the days in settings", async () => {
    const tenant = await person();
    const { leaseId } = await draftLease(tenant, await unitForRent());
    await call(cast.staff, "select rentals.save_lease_terms($1, current_date - 100, current_date + 20, $2, 5, 0, 0)", [leaseId, RENT]);
    await call(cast.staff, "select rentals.activate_lease($1)", [leaseId]);
    const far = await draftLease(await person(), await unitForRent());
    await call(cast.staff, "select rentals.save_lease_terms($1, current_date - 100, current_date + 200, $2, 5, 0, 0)", [far.leaseId, RENT]);
    await call(cast.staff, "select rentals.activate_lease($1)", [far.leaseId]);

    const { provider, sent } = fakeEmail();
    const told = () => db.sql.query<{ user_id: string }>("select user_id from rentals.notifications where kind = 'lease.ending' and link in ($1, '/account/lease') and dedupe_key like $2", [`/admin/leases/${leaseId}`, `lease:${leaseId}:ending:%`]);
    await alertLeasesEnding(db.sql, new Date(), { email: provider });
    expect((await told()).map((row) => row.user_id).sort()).toEqual([tenant.id, cast.staff.id, cast.admin.id].sort());
    const emails = sent.length;
    await alertLeasesEnding(db.sql, new Date(), { email: provider });
    expect((await told()).length).toBe(3);
    expect(sent.length).toBe(emails);
    expect((await db.sql.query("select 1 from rentals.notifications where dedupe_key like $1", [`lease:${far.leaseId}:ending:%`])).length).toBe(0);
  });
});

describe("policies: tenants, leases, charges, lease_requests (SPEC §4)", () => {
  let tenant: { id: string };
  let stranger: { id: string };
  let leaseId: string;
  let tenantId: string;

  beforeAll(async () => {
    tenant = await person();
    stranger = await person();
    const made = await activeLease(tenant);
    leaseId = made.leaseId;
    tenantId = (await lease(leaseId)).tenant_id;
    await call(tenant, "select rentals.request_lease_change($1, 'extension', '2027-05-20', '')", [leaseId]);
    // The stranger rents elsewhere, so they have a tenant row and a lease of their own.
    await activeLease(stranger);
  });

  const TABLES: [string, string][] = [["tenants", "id"], ["leases", "id"], ["charges", "lease_id"], ["lease_requests", "lease_id"]];
  const seen = async (actor: Actor, table: string, column: string) =>
    (await call(actor, `select count(*)::int as n from rentals.${table} where ${column} = $1`, [table === "tenants" ? tenantId : leaseId]))[0].n as unknown as number;

  it("the tenant reads their own tenant row, lease, charges and requests", async () => {
    expect(await seen(tenant, "tenants", "id")).toBe(1);
    expect(await seen(tenant, "leases", "id")).toBe(1);
    expect(await seen(tenant, "charges", "lease_id")).toBe(6);
    expect(await seen(tenant, "lease_requests", "lease_id")).toBe(1);
  });

  it("staff and admin read all four", async () => {
    for (const actor of [cast.staff, cast.admin]) {
      for (const [table, column] of TABLES) expect(await seen(actor, table, column), table).toBeGreaterThan(0);
    }
  });

  it("another tenant, an employee and a caretaker (even of that property) read none of them", async () => {
    for (const actor of [stranger, cast.employee, cast.caretaker]) {
      for (const [table, column] of TABLES) expect(await seen(actor, table, column), table).toBe(0);
    }
    // And the other tenant sees only what is theirs.
    expect((await call(stranger, "select count(*)::int as n from rentals.leases"))[0].n).toBe(1);
    expect((await call(stranger, "select count(*)::int as n from rentals.tenants"))[0].n).toBe(1);
  });

  it("a visitor who is not signed in has no access at all", async () => {
    for (const [table] of TABLES) {
      await expect(call("anon", `select count(*) from rentals.${table}`)).rejects.toThrow(/permission denied/);
    }
  });

  it("no role inserts, updates or deletes any of the four directly", async () => {
    for (const actor of [tenant, cast.caretaker, cast.staff, cast.admin]) {
      await expect(call(actor, "insert into rentals.tenants (profile_id) values ($1)", [cast.employee.id])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.tenants set notes = 'x' where id = $1", [tenantId])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.tenants where id = $1", [tenantId])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.leases set monthly_rent_centavos = 1 where id = $1", [leaseId])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.leases where id = $1", [leaseId])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "insert into rentals.lease_requests (lease_id, type, requested_date) values ($1, 'extension', '2028-01-01')", [leaseId])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.lease_requests set status = 'approved' where lease_id = $1", [leaseId])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.lease_requests where lease_id = $1", [leaseId])).rejects.toThrow(/permission denied/);
    }
  });

  it("office staff change a tenant's record through its function; the tenant and a caretaker cannot", async () => {
    for (const actor of [tenant, cast.caretaker]) {
      await expect(call(actor, "select rentals.save_tenant($1, $2, $3, $4, $5)", [tenantId, "A Name", "", "", ""])).rejects.toThrow(/Only office staff/);
    }
    await expect(call(cast.staff, "select rentals.save_tenant($1, $2, $3, $4, $5)", [tenantId, " ", "", "", ""])).rejects.toThrow(/legal name/);
    await call(cast.staff, "select rentals.save_tenant($1, $2, $3, $4, $5)", [tenantId, "Test Tenant Legal Name", "0917 555 0100", "Test Contact, 0917 555 0101", "Prefers text messages"]);
    const [row] = await db.sql.query<{ legal_name: string; emergency_contact: string }>("select legal_name, emergency_contact from rentals.tenants where id = $1", [tenantId]);
    expect(row).toEqual({ legal_name: "Test Tenant Legal Name", emergency_contact: "Test Contact, 0917 555 0101" });
  });

  it("the name of the leased place is given to its tenant", async () => {
    const [row] = await db.sql.query<{ unit_id: string }>("select unit_id from rentals.leases where id = $1", [leaseId]);
    expect((await call(tenant, "select rentals.place_title($1, null) as title", [row.unit_id]))[0].title).toMatch(/Test Property A/);
    expect((await call(cast.caretaker, "select rentals.place_title($1, null) as title", [row.unit_id]))[0].title).toBeNull();
  });
});
