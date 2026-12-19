import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCast, createTestDb, type Actor, type Cast, type TestDb } from "../helpers/db";
import { applyStatus, makeProperty, makeUnit } from "../helpers/inventory";
import { leasing, RENT } from "../helpers/leasing";

/** Build step 17: expenses (rules 72, 73, 74), the reports and the operations dashboard (rule 70, SPEC §6.3). Everything here is made up for the test. */

let db: TestDb;
let cast: Cast;
let property: string;
let propertyC: string;
let payrollOfficer: { id: string };
let hrOfficer: { id: string };
let supervisor: { id: string };
let kit: ReturnType<typeof leasing>;
let today: string;

type Expense = { id: string; expense_date: string; property_id: string | null; category: string; amount: number; description: string; receipt_path: string | null; ticket_id: string | null; status: string; created_by: string | null; void_reason: string };

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
  property = await makeProperty(db, "Test Property A");
  propertyC = await makeProperty(db, "Test Property C");
  payrollOfficer = { id: await db.createUser("payroll@example.test", { role: "employee", hrRole: "payroll" }) };
  hrOfficer = { id: await db.createUser("hr@example.test", { role: "employee", hrRole: "hr" }) };
  supervisor = { id: await db.createUser("supervisor@example.test", { role: "employee", hrRole: "supervisor" }) };
  await db.as(cast.admin, (run) => run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2)", [property, cast.caretaker.id]));
  kit = leasing(db, cast, property);
  today = (await db.sql.query<{ d: string }>("select rentals.manila_today()::text as d"))[0].d;
});
afterAll(() => db.close());

const call = <T = Record<string, string>>(actor: Actor, text: string, params: unknown[] = []) => db.as(actor, (run) => run<T>(text, params));
const one = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await db.sql.query<T>(text, params))[0];
const day = async (offset: number) => (await one<{ d: string }>("select (rentals.manila_today() + $1::int)::text as d", [offset])).d;
const record = (actor: Actor, fields: { date?: string; property?: string | null; category?: string; amount?: number; description?: string; receipt?: string | null } = {}) =>
  call(actor, "select rentals.record_expense($1, $2, $3, $4, $5, $6) as id", [
    fields.date ?? today, fields.property === undefined ? property : fields.property, fields.category ?? "supplies", fields.amount ?? 150_000, fields.description ?? "Test supplies", fields.receipt ?? null,
  ]).then((rows) => rows[0].id);
const expense = (id: string) =>
  one<Expense>(
    "select id, expense_date::text, property_id, category, amount_centavos::int as amount, description, receipt_path, ticket_id, status, created_by, void_reason from rentals.expenses where id = $1", [id]);
const audits = (id: string) => db.sql.query<{ action: string; note: string | null; actor_id: string | null }>("select action, note, actor_id from rentals.audit_log where table_name = 'expenses' and record_id = $1 order by created_at, action", [id]);
const openTicket = (unit: string) =>
  call(cast.staff, "select rentals.open_ticket($1, null, 'Leaking tap', '', false, null, null, null) as id", [unit]).then((rows) => rows[0].id);
const ticketExpenses = (ticket: string) =>
  db.sql.query<{ id: string; amount: number; status: string; category: string; property_id: string; expense_date: string; description: string }>(
    "select id, amount_centavos::int as amount, status, category, property_id, expense_date::text, description from rentals.expenses where ticket_id = $1", [ticket]);

describe("rule 73: an expense has a date, a property or none, a category, an amount and an optional receipt", () => {
  it("office staff record an expense for a property, and one for overhead", async () => {
    const receipt = `${cast.staff.id}/expenses/${randomUUID()}.pdf`;
    const id = await record(cast.staff, { category: "utilities", amount: 234_500, description: "Test water bill", receipt });
    expect(await expense(id)).toEqual({
      id, expense_date: today, property_id: property, category: "utilities", amount: 234_500, description: "Test water bill",
      receipt_path: receipt, ticket_id: null, status: "active", created_by: cast.staff.id, void_reason: "",
    });
    const overhead = await record(cast.admin, { property: null, category: "insurance" });
    expect((await expense(overhead)).property_id).toBeNull();
  });

  it("every category of the spec is accepted, and nothing else", async () => {
    for (const category of ["repairs", "utilities", "taxes", "insurance", "supplies", "other"]) {
      expect(await record(cast.staff, { category })).toMatch(/^[0-9a-f-]{36}$/);
    }
    await expect(record(cast.staff, { category: "gifts" })).rejects.toThrow(/kind of expense/);
  });

  it("refuses a future date, no amount, an unknown property and somebody else's receipt file", async () => {
    await expect(record(cast.staff, { date: await day(1) })).rejects.toThrow(/cannot be in the future/);
    await expect(record(cast.staff, { amount: 0 })).rejects.toThrow(/Enter the amount/);
    await expect(record(cast.staff, { property: randomUUID() })).rejects.toThrow(/property was not found/);
    await expect(record(cast.staff, { receipt: `${cast.admin.id}/expenses/${randomUUID()}.pdf` })).rejects.toThrow(/Upload the receipt again/);
    await expect(record(cast.staff, { receipt: `${cast.staff.id}/proofs/${randomUUID()}.pdf` })).rejects.toThrow(/expenses_receipt_path_check/);
  });

  it("a tenant, an employee and a caretaker cannot record an expense; a visitor cannot call it at all", async () => {
    for (const actor of [cast.tenant, cast.employee, cast.caretaker, hrOfficer, supervisor]) {
      await expect(record(actor)).rejects.toThrow(/Only office staff record expenses/);
    }
    await expect(record("anon")).rejects.toThrow(/permission denied/);
  });
});

describe("payroll cost is HR data: only the admin and the payroll officer record and read it", () => {
  let payroll: string;
  let other: string;

  beforeAll(async () => {
    payroll = await record(cast.admin, { property: null, category: "payroll", amount: 9_000_000, description: "Test pay period" });
    other = await record(cast.staff, { category: "taxes", amount: 50_000 });
  });

  it("office staff, a caretaker, an employee, a tenant, the HR officer and a supervisor are refused; the payroll officer is not", async () => {
    for (const actor of [cast.staff, cast.caretaker, cast.employee, cast.tenant, hrOfficer, supervisor]) {
      await expect(record(actor, { property: null, category: "payroll" })).rejects.toThrow(/Payroll cost is entered by the admin or the payroll officer/);
    }
    const id = await record(payrollOfficer, { property: null, category: "payroll", amount: 100 });
    expect((await expense(id)).created_by).toBe(payrollOfficer.id);
  });

  it("a payroll expense takes no receipt file", async () => {
    await expect(record(cast.admin, { property: null, category: "payroll", receipt: `${cast.admin.id}/expenses/${randomUUID()}.pdf` })).rejects.toThrow(/takes no receipt file/);
  });

  it("row policy on expenses, per role", async () => {
    const seen = (actor: Actor) => call<{ category: string }>(actor, "select category from rentals.expenses where id in ($1, $2) order by category", [payroll, other]).then((rows) => rows.map((row) => row.category));
    expect(await seen(cast.admin)).toEqual(["payroll", "taxes"]);
    expect(await seen(cast.staff)).toEqual(["taxes"]);
    expect(await seen(payrollOfficer)).toEqual(["payroll"]);
    for (const actor of [cast.tenant, cast.employee, cast.caretaker, hrOfficer, supervisor]) {
      expect(await call(actor, "select id from rentals.expenses")).toEqual([]);
    }
    await expect(call("anon", "select id from rentals.expenses")).rejects.toThrow(/permission denied/);
  });

  it("nobody writes the table directly, whatever their role", async () => {
    for (const actor of [cast.tenant, cast.employee, cast.caretaker, cast.staff, cast.admin, payrollOfficer, "anon" as const]) {
      await expect(call(actor, "insert into rentals.expenses (expense_date, category, amount_centavos) values (current_date, 'other', 100)")).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.expenses set amount_centavos = 1 where id = $1", [other])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.expenses where id = $1", [other])).rejects.toThrow(/permission denied/);
    }
  });

  it("office staff cannot change a payroll expense, and do not get it in the expenses report; the admin does", async () => {
    await expect(call(cast.staff, "select rentals.edit_expense($1, 'x', null)", [payroll])).rejects.toThrow(/not found/);
    const rows = (actor: Actor) => call<{ category: string }>(actor, "select category from rentals.report_expenses($1, $1)", [today]).then((list) => list.filter((row) => row.category === "payroll").length);
    expect(await rows(cast.staff)).toBe(0);
    expect(await rows(cast.admin)).toBe(2);
  });
});

describe("rule 74: corrected by voiding and entering a new one; voids and edits are audited", () => {
  it("only the admin voids, with a reason, once; the void is in the audit log", async () => {
    const id = await record(cast.staff, { amount: 77_700 });
    for (const actor of [cast.tenant, cast.employee, cast.caretaker, cast.staff, payrollOfficer]) {
      await expect(call(actor, "select rentals.void_expense($1, 'Typed twice')", [id])).rejects.toThrow(/Only the admin voids an expense/);
    }
    await expect(call(cast.admin, "select rentals.void_expense($1, ' ')", [id])).rejects.toThrow(/Say why/);
    await call(cast.admin, "select rentals.void_expense($1, 'Typed twice')", [id]);
    expect(await expense(id)).toMatchObject({ status: "void", void_reason: "Typed twice", amount: 77_700 });
    expect(await audits(id)).toEqual([{ action: "expense.voided", note: "Typed twice", actor_id: cast.admin.id }]);
    await expect(call(cast.admin, "select rentals.void_expense($1, 'Again')", [id])).rejects.toThrow(/already void/);
    await expect(call(cast.staff, "select rentals.edit_expense($1, 'New note', null)", [id])).rejects.toThrow(/is void/);
  });

  it("the note and the receipt can be changed, and that is audited; nothing else changes", async () => {
    const id = await record(cast.staff, { description: "Test note" });
    const receipt = `${cast.staff.id}/expenses/${randomUUID()}.jpg`;
    await call(cast.staff, "select rentals.edit_expense($1, 'Better note', $2)", [id, receipt]);
    expect(await expense(id)).toMatchObject({ description: "Better note", receipt_path: receipt, amount: 150_000, status: "active" });
    expect(await audits(id)).toEqual([{ action: "expense.edited", note: null, actor_id: cast.staff.id }]);
    // Saving the same again writes no second audit row.
    await call(cast.staff, "select rentals.edit_expense($1, 'Better note', null)", [id]);
    expect(await audits(id)).toHaveLength(1);
    for (const actor of [cast.tenant, cast.employee, cast.caretaker]) {
      await expect(call(actor, "select rentals.edit_expense($1, 'x', null)", [id])).rejects.toThrow(/Only office staff change expenses/);
    }
  });

  it("the amount, date, category and property never change, and a row is never deleted, even outside the app's functions", async () => {
    const id = await record(cast.staff);
    await expect(db.sql.query("update rentals.expenses set amount_centavos = 1 where id = $1", [id])).rejects.toThrow(/changed only on the expenses screen/);
    await expect(db.sql.query("delete from rentals.expenses where id = $1", [id])).rejects.toThrow(/not deleted/);
    await db.pg.exec("begin; select set_config('rentals.expense_rule', 'on', true);");
    await expect(db.sql.query("update rentals.expenses set amount_centavos = 1 where id = $1", [id])).rejects.toThrow(/void it and enter a new one/);
    await db.pg.exec("rollback");
  });
});

describe("rule 72: the cost of a resolved ticket is exactly one repairs expense", () => {
  it("resolving with a cost creates it; changing the cost updates the same row; 0 voids it; a new cost brings it back", async () => {
    const unit = await makeUnit(db, property);
    const ticket = await openTicket(unit);
    expect(await ticketExpenses(ticket)).toEqual([]);
    await call(cast.staff, "select rentals.resolve_ticket($1, 'Fixed', 125000)", [ticket]);
    const [first] = await ticketExpenses(ticket);
    expect(first).toMatchObject({ amount: 125_000, status: "active", category: "repairs", property_id: property, expense_date: today });
    expect(first.description).toMatch(/^Ticket #\d+: Leaking tap$/);

    await call(cast.staff, "select rentals.set_ticket_cost($1, 180000)", [ticket]);
    expect(await ticketExpenses(ticket)).toEqual([{ ...first, amount: 180_000 }]);
    // The same cost again changes nothing and audits nothing.
    await call(cast.staff, "select rentals.set_ticket_cost($1, 180000)", [ticket]);
    await call(cast.staff, "select rentals.set_ticket_cost($1, 0)", [ticket]);
    expect(await ticketExpenses(ticket)).toEqual([{ ...first, amount: 180_000, status: "void" }]);
    await call(cast.staff, "select rentals.set_ticket_cost($1, 90000)", [ticket]);
    expect(await ticketExpenses(ticket)).toEqual([{ ...first, amount: 90_000 }]);
    expect((await audits(first.id)).map((row) => row.action)).toEqual(["expense.edited", "expense.voided", "expense.edited"]);
  });

  it("a ticket resolved without a cost has no expense until the office enters the cost", async () => {
    const ticket = await openTicket(await makeUnit(db, property));
    await call(cast.caretaker, "select rentals.resolve_ticket($1, 'Fixed')", [ticket]);
    expect(await ticketExpenses(ticket)).toEqual([]);
    await call(cast.staff, "select rentals.set_ticket_cost($1, 40000)", [ticket]);
    expect(await ticketExpenses(ticket)).toMatchObject([{ amount: 40_000, status: "active" }]);
  });

  it("a cost on a ticket that is still open, or cancelled, is no expense", async () => {
    const open = await openTicket(await makeUnit(db, property));
    await call(cast.staff, "select rentals.set_ticket_cost($1, 40000)", [open]);
    expect(await ticketExpenses(open)).toEqual([]);
    await call(cast.staff, "select rentals.cancel_ticket($1, 'Not needed')", [open]);
    expect(await ticketExpenses(open)).toEqual([]);
  });

  it("the expense of a ticket is not voided by hand", async () => {
    const ticket = await openTicket(await makeUnit(db, property));
    await call(cast.staff, "select rentals.resolve_ticket($1, 'Fixed', 5000)", [ticket]);
    const [row] = await ticketExpenses(ticket);
    await expect(call(cast.admin, "select rentals.void_expense($1, 'Wrong amount')", [row.id])).rejects.toThrow(/Change the cost on the ticket/);
  });

  it("a ticket resolved with a cost before this step gets its expense when the migration runs, once", async () => {
    const ticket = await openTicket(await makeUnit(db, property));
    await db.pg.exec("alter table rentals.maintenance_tickets disable trigger maintenance_tickets_expense");
    await call(cast.staff, "select rentals.resolve_ticket($1, 'Fixed', 61000)", [ticket]);
    await db.pg.exec("alter table rentals.maintenance_tickets enable trigger maintenance_tickets_expense");
    expect(await ticketExpenses(ticket)).toEqual([]);
    const migration = readFileSync(fileURLToPath(new URL("../../supabase/migrations/0021_expenses_reports.sql", import.meta.url)), "utf8");
    await db.pg.exec(migration);
    await db.pg.exec(migration);
    expect(await ticketExpenses(ticket)).toMatchObject([{ amount: 61_000, status: "active", category: "repairs" }]);
  });
});

describe("reports (SPEC §6.3): one database function each, office staff only", () => {
  const REPORTS = [
    "select * from rentals.report_rent_roll()",
    "select * from rentals.report_collections(current_date - 30, current_date)",
    "select * from rentals.report_arrears()",
    "select * from rentals.report_deposit_liability()",
    "select * from rentals.report_occupancy()",
    "select * from rentals.report_expenses(current_date - 30, current_date)",
  ];
  let lease: Awaited<ReturnType<typeof kit.activeLease>>;
  let tenantName: string;
  let start: string;

  beforeAll(async () => {
    // A lease that began 40 days ago and ends in 5 days, with nothing paid yet.
    start = await day(-40);
    lease = await kit.activeLease(undefined, start, await day(5));
    tenantName = (await one<{ legal_name: string }>("select legal_name from rentals.tenants where profile_id = $1", [lease.tenant.id])).legal_name;
  });

  it("a tenant, an employee, a caretaker and the payroll officer are refused every report; a visitor cannot call them", async () => {
    for (const text of REPORTS) {
      for (const actor of [cast.tenant, cast.employee, cast.caretaker, payrollOfficer, lease.tenant]) {
        await expect(call(actor, text)).rejects.toThrow(/Reports are for office staff/);
      }
      await expect(call("anon", text)).rejects.toThrow(/permission denied/);
      expect(Array.isArray(await call(cast.staff, text))).toBe(true);
    }
  });

  it("arrears aging puts what is past due in the right column", async () => {
    const overdue = (await kit.charges(lease.leaseId)).filter((charge) => charge.due_date < today);
    const total = overdue.reduce((sum, charge) => sum + charge.amount - charge.paid, 0);
    // Due on the first day, 40 days ago: the part-month rent, the advance and the deposit.
    const atStart = overdue.filter((charge) => charge.due_date === start).reduce((sum, charge) => sum + charge.amount, 0);
    expect(atStart).toBeGreaterThanOrEqual(3 * RENT);
    const rows = await call<Record<string, string | number>>(cast.staff, "select property, tenant, lease_status, oldest_due_date::text, days_1_30_centavos::int as a, days_31_60_centavos::int as b, days_61_90_centavos::int as c, over_90_centavos::int as d, total_centavos::int as total from rentals.report_arrears($1) where tenant = $2", [property, tenantName]);
    expect(rows).toEqual([{ property: "Test Property A", tenant: tenantName, lease_status: "active", oldest_due_date: start, a: total - atStart, b: atStart, c: 0, d: 0, total }]);
    expect(await call(cast.staff, "select 1 from rentals.report_arrears($1)", [propertyC])).toEqual([]);
  });

  it("rent roll, collections and deposit liability follow the payments; money taken out of a deposit is not a collection", async () => {
    const charges = await kit.charges(lease.leaseId);
    const deposit = charges.find((charge) => charge.type === "deposit")!;
    const due = charges.filter((charge) => charge.due_date <= today).reduce((sum, charge) => sum + charge.amount, 0);
    await kit.pay(lease.leaseId, 2 * RENT, { first: [deposit.id] });

    const roll = await call(cast.staff, "select property, lease_start::text, monthly_rent_centavos::int as rent, due_day, deposit_held_centavos::int as held, balance_due_centavos::int as balance from rentals.report_rent_roll() where tenant = $1 and property = 'Test Property A'", [tenantName]);
    expect(roll).toEqual([{ property: "Test Property A", lease_start: start, rent: RENT, due_day: 5, held: 2 * RENT, balance: due - 2 * RENT }]);

    const collected = () => call(cast.staff, "select paid_on::text, method, amount_centavos::int as amount, refunded_centavos::int as refunded, net_centavos::int as net from rentals.report_collections($1, $1, $2) where tenant = $3", [today, property, tenantName]);
    expect(await collected()).toEqual([{ paid_on: today, method: "cash", amount: 2 * RENT, refunded: 0, net: 2 * RENT }]);
    expect(await call(cast.staff, "select 1 from rentals.report_collections($1, $1) where tenant = $2", [await day(-1), tenantName])).toEqual([]);
    await expect(call(cast.staff, "select 1 from rentals.report_collections($1, $2)", [today, await day(-1)])).rejects.toThrow(/first and last day/);

    // Move-out: the unpaid rent is taken out of the deposit (rule 21). That is not new money.
    await kit.completeChecklist(lease.leaseId, "move_out");
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.payments where lease_id = $1 and method = 'deposit'", [lease.leaseId])).n).toBeGreaterThan(0);
    expect(await collected()).toHaveLength(1);

    const liability = await call<{ received: number; deducted: number; refunded: number; held: number }>(cast.staff, "select received_centavos::int as received, deducted_centavos::int as deducted, refunded_centavos::int as refunded, held_centavos::int as held from rentals.report_deposit_liability($1) where tenant = $2", [property, tenantName]);
    expect(liability).toHaveLength(1);
    expect(liability[0].received).toBe(2 * RENT);
    expect(liability[0].deducted).toBeGreaterThan(0);
    expect(liability[0].held).toBe(liability[0].received - liability[0].deducted - liability[0].refunded);
    const held = await one<{ held: number }>("select rentals.deposit_held($1)::int as held", [lease.leaseId]);
    expect(liability[0].held).toBe(held.held);
  });

  it("occupancy counts the places on offer and those with an active lease", async () => {
    const kitC = leasing(db, cast, propertyC);
    await kitC.activeLease();
    await applyStatus(db, { unitId: await makeUnit(db, propertyC) }, "available");
    await makeUnit(db, propertyC); // still a draft: not on offer
    const rows = await call(cast.staff, "select property, places, occupied, reserved, available, maintenance, not_offered, occupancy_percent::float8 as percent from rentals.report_occupancy($1)", [propertyC]);
    expect(rows).toEqual([{ property: "Test Property C", places: 2, occupied: 1, reserved: 0, available: 1, maintenance: 0, not_offered: 1, percent: 50 }]);
  });

  it("the expenses report takes a period and a property, names overhead, and leaves out void rows", async () => {
    const past = await day(-200);
    const kept = await record(cast.staff, { date: past, property: propertyC, amount: 11_100, description: "Test kept" });
    const voided = await record(cast.staff, { date: past, property: propertyC, amount: 22_200 });
    await record(cast.staff, { date: past, property: null, amount: 33_300, category: "other", description: "Test overhead" });
    await call(cast.admin, "select rentals.void_expense($1, 'Typed twice')", [voided]);
    const rows = await call(cast.staff, "select expense_date::text, property, category, description, ticket_number, amount_centavos::int as amount from rentals.report_expenses($1, $1) order by amount", [past]);
    expect(rows).toEqual([
      { expense_date: past, property: "Test Property C", category: "supplies", description: "Test kept", ticket_number: null, amount: 11_100 },
      { expense_date: past, property: "Overhead", category: "other", description: "Test overhead", ticket_number: null, amount: 33_300 },
    ]);
    expect(await call(cast.staff, "select description from rentals.report_expenses($1, $1, $2)", [past, propertyC])).toEqual([{ description: "Test kept" }]);
    expect((await expense(kept)).status).toBe("active");
  });
});

describe("operations dashboard (SPEC §6.3)", () => {
  type Dashboard = {
    money: boolean; places: Record<string, number>; arrivals: { day: string; property: string; place: string; kind: string }[]; arrivals_count: number;
    move_outs: { day: string; property: string; place: string }[]; move_outs_count: number; open_tickets: number; blocking_tickets: number;
    expiring_leases: number; expiring_holds: number; due_this_week_count?: number; due_this_week_centavos?: number; overdue_count?: number; overdue_centavos?: number; proofs_to_review?: number;
  };
  const dashboard = async (actor: Actor) => (await call<{ d: Dashboard }>(actor, "select rentals.operations_dashboard() as d"))[0].d;

  it("a tenant, an employee and the payroll officer are refused; a visitor cannot call it", async () => {
    for (const actor of [cast.tenant, cast.employee, payrollOfficer]) {
      await expect(dashboard(actor)).rejects.toThrow(/for the back office/);
    }
    await expect(dashboard("anon")).rejects.toThrow(/permission denied/);
  });

  it("counts arrivals, move-outs, tickets, charges and proofs as they happen", async () => {
    const before = await dashboard(cast.staff);
    // A lease on property C that starts in 3 days, and one that ends in 4 days with rent unpaid.
    const kitC = leasing(db, cast, propertyC);
    const arriving = await kitC.draftLease(await kitC.person(), await kitC.unitForRent());
    await kitC.setTerms(arriving.leaseId, await day(3), await day(200));
    const leaving = await kitC.activeLease(undefined, await day(-20), await day(4));
    const unit = await makeUnit(db, propertyC);
    await applyStatus(db, { unitId: unit }, "available");
    await call(cast.staff, "select rentals.open_ticket($1, null, 'Broken door', '', true, null, null, null)", [unit]);
    await call(leaving.tenant, "select rentals.submit_payment_proof($1, 100000, 'bank', $3, 'REF-9', $2, null)", [leaving.leaseId, `${leaving.tenant.id}/proofs/${randomUUID()}.jpg`, today]);
    const after = await dashboard(cast.staff);

    expect(after.money).toBe(true);
    expect(after.arrivals_count).toBe(before.arrivals_count + 1);
    expect(after.arrivals.filter((row) => row.property === "Test Property C")).toEqual([{ day: await day(3), property: "Test Property C", place: expect.any(String), kind: "lease" }]);
    expect(after.move_outs_count).toBe(before.move_outs_count + 1);
    expect(after.move_outs.filter((row) => row.property === "Test Property C")).toEqual([{ day: await day(4), property: "Test Property C", place: expect.any(String) }]);
    expect(after.expiring_leases).toBe(before.expiring_leases + 1);
    expect(after.open_tickets).toBe(before.open_tickets + 1);
    expect(after.blocking_tickets).toBe(before.blocking_tickets + 1);
    expect(after.places.maintenance ?? 0).toBe((before.places.maintenance ?? 0) + 1);
    expect(after.proofs_to_review).toBe((before.proofs_to_review ?? 0) + 1);
    const overdue = (await kitC.charges(leaving.leaseId)).filter((charge) => charge.due_date < today);
    expect(after.overdue_count).toBe((before.overdue_count ?? 0) + overdue.length);
    expect(after.overdue_centavos).toBe((before.overdue_centavos ?? 0) + overdue.reduce((sum, charge) => sum + charge.amount, 0));
    const weekEnd = await day(6);
    const dueSoon = [...(await kitC.charges(leaving.leaseId)), ...(await kitC.charges(arriving.leaseId))].filter((charge) => charge.due_date >= today && charge.due_date <= weekEnd);
    expect(after.due_this_week_count).toBe((before.due_this_week_count ?? 0) + dueSoon.length);
  });

  it("a caretaker sees only their own properties and no money", async () => {
    const mine = await dashboard(cast.caretaker);
    expect(mine.money).toBe(false);
    for (const key of ["due_this_week_count", "due_this_week_centavos", "overdue_count", "overdue_centavos", "proofs_to_review"]) {
      expect(mine).not.toHaveProperty(key);
    }
    expect([...mine.arrivals, ...mine.move_outs].every((row) => row.property === "Test Property A")).toBe(true);
    const counted = await db.sql.query<{ status: string; n: number }>("select status, count(*)::int as n from rentals.units where property_id = $1 and rent_mode = 'whole' group by status", [property]);
    expect(mine.places).toEqual(Object.fromEntries(counted.map((row) => [row.status, row.n])));
    const tickets = await one<{ n: number }>("select count(*)::int as n from rentals.maintenance_tickets where property_id = $1 and status in ('open', 'in_progress')", [property]);
    expect(mine.open_tickets).toBe(tickets.n);
    // A caretaker with no property sees nothing at all.
    const unassigned = { id: await db.createUser("caretaker.none@example.test", { role: "caretaker" }) };
    expect(await dashboard(unassigned)).toMatchObject({ money: false, places: {}, arrivals_count: 0, move_outs_count: 0, open_tickets: 0, expiring_leases: 0, expiring_holds: 0 });
  });
});
