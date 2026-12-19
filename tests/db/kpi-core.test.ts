import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JOBS, runJobs } from "@/lib/cron/jobs";
import { KPI_KEYS, KPIS, type KpiKey } from "@/lib/kpi/definitions";
import { asSystem, kpiBatch } from "@/lib/kpi/kpis";
import { createCast, createTestDb, type Actor, type TestDb } from "../helpers/db";
import { createHrCast, hrKit, manilaInstant, type HrCast } from "../helpers/hr";
import { applyStatus, makeProperty, makeUnit } from "../helpers/inventory";
import { backdated, type Answer } from "../helpers/kpi";
import { leasing, RENT } from "../helpers/leasing";

/**
 * Build step 22: KPI functions (rules 70, 75), the occupancy snapshot (rule
 * 71), definitions, targets (rules 76, 78) and who sees what (rule 81).
 * Every name and figure here is made up for the test. The figures are worked
 * by hand in the comments beside them.
 */

let db: TestDb;
let cast: HrCast;
let staffPayroll: { id: string };
let propertyA: string;
let propertyB: string;
let today: string;
let kitA: ReturnType<typeof leasing>;
let kitB: ReturnType<typeof leasing>;
let leaseA: Awaited<ReturnType<typeof kitA.activeLease>>;
let leaseB: Awaited<ReturnType<typeof kitB.activeLease>>;
let everyone: Actor[];

const call = <T = Record<string, unknown>>(actor: Actor, text: string, params: unknown[] = []) => db.as(actor, (run) => run<T>(text, params));
const one = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await db.sql.query<T>(text, params))[0];

/** One KPI as a signed-in person gets it. */
async function kpi(actor: Actor, key: KpiKey, from: string, to: string, property: string | null = null): Promise<Answer> {
  const [row] = await call<{ answer: Answer[] }>(actor, "select rentals.kpi_values($1::jsonb, $2) as answer", [JSON.stringify([{ key, from, to }]), property]);
  const answer = row.answer[0];
  return { ...answer, value: answer.value === null ? null : Number(answer.value), target: answer.target === null ? null : Number(answer.target) };
}
const value = async (actor: Actor, key: KpiKey, from: string, to: string, property: string | null = null) => (await kpi(actor, key, from, to, property)).value;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createHrCast(db, await createCast(db));
  staffPayroll = { id: await db.createUser("staff.payroll@example.test", { role: "staff", hrRole: "payroll" }) };
  everyone = [cast.tenant, cast.employee, cast.caretaker, cast.staff, cast.admin, cast.hr, cast.payroll, cast.supervisor, staffPayroll];
  propertyA = await makeProperty(db, "Test Property A");
  propertyB = await makeProperty(db, "Test Property B");
  await db.as(cast.admin, (run) => run("insert into rentals.property_staff (property_id, profile_id) values ($1, $2)", [propertyA, cast.caretaker.id]));
  today = (await one<{ d: string }>("select rentals.manila_today()::text as d")).d;
  kitA = leasing(db, cast, propertyA);
  kitB = leasing(db, cast, propertyB);
  // The lease of tests/helpers/leasing.ts, a year earlier so that all of it is in the past:
  //   rent Jan 16–31  516,129   due 2026-01-16      advance 1,000,000  due 2026-01-16
  //   deposit       2,000,000   due 2026-01-16      rent Feb 1,000,000 due 2026-02-05
  //   rent Mar      1,000,000   due 2026-03-05      rent Apr 1–15 500,000 due 2026-04-05
  leaseA = await kitA.activeLease(undefined, "2026-01-16", "2026-04-15");
  leaseB = await kitB.activeLease(undefined, "2026-01-16", "2026-04-15");
});
afterAll(() => db.close());

describe("rule 75: the definitions", () => {
  it("the table holds the 22 KPIs of rule 75, and the code's list agrees with it key by key", async () => {
    const rows = await db.sql.query<{ key: string; name: string; category: string; unit: string; direction: string; timing: string; audience: string; formula: string }>(
      "select key, name, category, unit, direction, timing, audience, formula from rentals.kpi_definitions order by sort_order");
    expect(rows.map((row) => row.key)).toEqual([...KPI_KEYS]);
    expect(rows).toHaveLength(22);
    for (const row of rows) {
      const { formula, ...rest } = row;
      expect(rest).toEqual(KPIS[row.key as KpiKey]);
      expect(formula.length).toBeGreaterThan(20);
    }
  });

  it("row policy on kpi_definitions, per role (rule 81): money KPIs for office staff, HR KPIs for hr and payroll, payroll figures for payroll", async () => {
    const seen = async (actor: Actor) => (await call<{ audience: string }>(actor, "select distinct audience from rentals.kpi_definitions order by 1")).map((row) => row.audience);
    expect(await seen(cast.admin)).toEqual(["hr", "money", "money_payroll", "payroll"]);
    expect(await seen(cast.staff)).toEqual(["money"]);
    expect(await seen(staffPayroll)).toEqual(["hr", "money", "money_payroll", "payroll"]);
    expect(await seen(cast.hr)).toEqual(["hr"]);
    expect(await seen(cast.payroll)).toEqual(["hr", "payroll"]);
    for (const actor of [cast.tenant, cast.employee, cast.caretaker, cast.supervisor]) expect(await seen(actor)).toEqual([]);
    await expect(call("anon", "select 1 from rentals.kpi_definitions")).rejects.toThrow(/permission denied/);
  });

  it("nobody writes kpi_definitions, whatever their role", async () => {
    for (const actor of [...everyone, "anon" as const]) {
      await expect(call(actor, "insert into rentals.kpi_definitions (key, name, category, unit, direction, timing, audience, formula, sort_order) values ('x', 'x', 'hr', 'count', 'up', 'period', 'money', 'x', 1)")).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.kpi_definitions set audience = 'money'")).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.kpi_definitions")).rejects.toThrow(/permission denied/);
    }
  });
});

describe("rule 81: who may ask for which KPI", () => {
  const allowed: Record<string, (keyof HrCast | "staffPayroll")[]> = {
    money: ["staff", "admin", "staffPayroll"],
    money_payroll: ["admin", "staffPayroll"],
    hr: ["admin", "hr", "payroll", "staffPayroll"],
    payroll: ["admin", "payroll", "staffPayroll"],
  };

  it("every KPI answers the roles of its audience and refuses every other role", async () => {
    const people: Record<string, Actor> = { ...cast, staffPayroll };
    for (const key of KPI_KEYS) {
      for (const [name, actor] of Object.entries(people)) {
        const ask = call(actor, "select rentals.kpi_values($1::jsonb, null)", [JSON.stringify([{ key, from: "2026-02-01", to: "2026-02-28" }])]);
        if (allowed[KPIS[key].audience].includes(name as keyof HrCast)) await expect(ask, `${key} as ${name}`).resolves.toHaveLength(1);
        else await expect(ask, `${key} as ${name}`).rejects.toThrow(/This KPI is not for your role/);
      }
    }
  });

  it("one KPI that is not for the caller refuses the whole list; a visitor cannot call it at all", async () => {
    const mixed = JSON.stringify([{ key: "occupancy_rate", from: "2026-02-01", to: "2026-02-28" }, { key: "headcount", from: "2026-02-01", to: "2026-02-28" }]);
    await expect(call(cast.staff, "select rentals.kpi_values($1::jsonb, null)", [mixed])).rejects.toThrow(/not for your role/);
    await expect(call(cast.hr, "select rentals.kpi_values($1::jsonb, null)", [mixed])).rejects.toThrow(/not for your role/);
    await expect(call("anon", "select rentals.kpi_values($1::jsonb, null)", [mixed])).rejects.toThrow(/permission denied/);
  });

  it("the functions behind it cannot be called directly by anyone signed in", async () => {
    const direct = [
      "select rentals.kpi_compute('headcount', date '2026-02-01', date '2026-02-28', null, true)",
      "select rentals.kpi_net_operating_income(date '2026-02-01', date '2026-02-28', null)",
      "select rentals.kpi_payroll_cost_ratio(date '2026-02-01', date '2026-02-28', null)",
      "select rentals.kpi_expenses_by_category(date '2026-02-01', date '2026-02-28', null, true)",
      "select rentals.kpi_headcount(date '2026-02-01', date '2026-02-28', null)",
      "select rentals.kpi_rent_collected(date '2026-02-01', date '2026-02-28', null)",
      "select * from rentals.kpi_hr_days(date '2026-02-01', date '2026-02-28', null)",
      "select * from rentals.collections_rows(date '2026-02-01', date '2026-02-28', null)",
      "select * from rentals.occupancy_rows(date '2026-02-01', date '2026-02-28')",
      "select * from rentals.occupancy_summary(date '2026-02-01', date '2026-02-28', null)",
      "select rentals.write_occupancy_snapshot()",
      "select rentals.kpi_target_for('occupancy_rate', null, date '2026-02-01')",
    ];
    for (const text of direct) {
      for (const actor of [...everyone, "anon" as const]) await expect(call(actor, text), text).rejects.toThrow(/permission denied/);
    }
  });

  it("refuses a KPI that does not exist, a period of more than a year, a period the wrong way round and an unknown property", async () => {
    const ask = (request: object, property: string | null = null) => call(cast.admin, "select rentals.kpi_values($1::jsonb, $2)", [JSON.stringify([request]), property]);
    await expect(ask({ key: "profit", from: "2026-02-01", to: "2026-02-28" })).rejects.toThrow(/no such KPI/);
    await expect(ask({ key: "headcount", from: "2025-01-01", to: "2026-02-28" })).rejects.toThrow(/at most a year/);
    await expect(ask({ key: "headcount", from: "2026-03-01", to: "2026-02-28" })).rejects.toThrow(/at most a year/);
    await expect(ask({ key: "headcount", from: "soon", to: "2026-02-28" })).rejects.toThrow(/at most a year/);
    await expect(ask({ key: "headcount", from: "2026-02-01", to: "2026-02-28" }, randomUUID())).rejects.toThrow(/property was not found/);
    await expect(call(cast.admin, "select rentals.kpi_values('{}'::jsonb, null)")).rejects.toThrow(/list of at most 300/);
  });
});

describe("rule 71: the occupancy snapshot", () => {
  let unitOne: string;
  let unitTwo: string;
  let draft: string;

  const rowsOn = (day: string) => db.sql.query<{ unit_id: string; status: string }>("select unit_id, status from rentals.occupancy_daily where day = $1 order by status, unit_id", [day]);
  const dayAt = async (offset: number) => (await one<{ d: string }>("select (rentals.manila_today() + $1::int)::text as d", [offset])).d;

  beforeAll(async () => {
    const propertyS = await makeProperty(db, "Test Property S");
    unitOne = await makeUnit(db, propertyS);
    unitTwo = await makeUnit(db, propertyS);
    draft = await makeUnit(db, propertyS);
    await applyStatus(db, { unitId: unitOne }, "available");
    await applyStatus(db, { unitId: unitTwo }, "maintenance");
  });

  it("before today's snapshot is written, a period that includes today reads today from the live statuses", async () => {
    expect(await rowsOn(today)).toEqual([]);
    // Property S today: one available, one under maintenance, one draft. Properties A and B: one occupied unit each.
    // On offer 2 + 1 + 1 = 4 place-days, occupied 2: 50.0%.
    const all = await kpi(cast.staff, "occupancy_rate", today, today);
    expect(all.value).toBe(50);
    expect(all.detail).toEqual({ occupied_days: 2, offered_days: 4, days_recorded: 1 });
    expect(await value(cast.staff, "vacant_days", today, today)).toBe(2);
    expect(await value(cast.staff, "occupancy_rate", today, today, propertyA)).toBe(100);
  });

  it("the scheduled job writes one row per unit and bed for the Manila day, and nothing the second time", async () => {
    const first = await runJobs({ write_occupancy_snapshot: JOBS.write_occupancy_snapshot }, { now: new Date(), sql: () => db.sql });
    expect(first).toMatchObject({ ok: true, ran: ["write_occupancy_snapshot"] });
    const written = await rowsOn(today);
    expect(written).toHaveLength(5);
    expect(written.filter((row) => [unitOne, unitTwo, draft].includes(row.unit_id)).map((row) => row.status)).toEqual(["available", "draft", "maintenance"]);

    await runJobs({ write_occupancy_snapshot: JOBS.write_occupancy_snapshot }, { now: new Date(), sql: () => db.sql });
    expect(await rowsOn(today)).toEqual(written);
    expect((await one<{ n: number }>("select rentals.write_occupancy_snapshot()::int as n")).n).toBe(0);
  });

  it("so the figure does not change when the status changes later the same day, or when history is looked at later", async () => {
    await applyStatus(db, { unitId: unitOne }, "inactive");
    expect(await value(cast.staff, "occupancy_rate", today, today)).toBe(50);
    await applyStatus(db, { unitId: unitOne }, "available");
  });

  it("days the route missed are filled in from the status log, 31 days back at most", async () => {
    const late = await makeUnit(db, propertyB);
    await applyStatus(db, { unitId: late }, "available");
    // The unit was made ten days ago as a draft and put on offer at noon yesterday.
    await backdated(db, async () => {
      await db.sql.query("update rentals.status_log set created_at = now() - interval '10 days' where unit_id = $1 and new_status = 'draft'", [late]);
      await db.sql.query("update rentals.status_log set created_at = $2 where unit_id = $1 and new_status = 'available'", [late, manilaInstant(await dayAt(-1), "12:00")]);
      // The last snapshot before today was three days ago.
      await db.sql.query("insert into rentals.occupancy_daily (day, unit_id, property_id, status) values ($2, $1, $3, 'draft')", [late, await dayAt(-3), propertyB]);
    });
    await db.sql.query("select rentals.write_occupancy_snapshot()");
    const history = await db.sql.query<{ day: string; status: string }>("select day::text, status from rentals.occupancy_daily where unit_id = $1 order by day", [late]);
    expect(history).toEqual([
      { day: await dayAt(-3), status: "draft" },
      { day: await dayAt(-2), status: "draft" },
      { day: await dayAt(-1), status: "available" },
      { day: today, status: "available" },
    ]);
    // Units that did not exist on those days get no row for them.
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.occupancy_daily where unit_id = $1", [unitOne])).n).toBe(1);
  });

  it("occupancy_daily is never edited: no update, delete or truncate, even for the server", async () => {
    for (const actor of ["app_rentals" as const]) {
      await expect(call(actor, "update rentals.occupancy_daily set status = 'occupied'")).rejects.toThrow(/append-only|permission denied/);
      await expect(call(actor, "delete from rentals.occupancy_daily")).rejects.toThrow(/append-only|permission denied/);
    }
    await expect(db.sql.query("update rentals.occupancy_daily set status = 'occupied'")).rejects.toThrow(/append-only/);
    await expect(db.sql.query("delete from rentals.occupancy_daily")).rejects.toThrow(/append-only/);
    await expect(db.sql.query("truncate rentals.occupancy_daily")).rejects.toThrow(/append-only/);
  });

  it("row policy on occupancy_daily, per role: office staff read it, nobody else, and nobody writes it", async () => {
    const count = async (actor: Actor) => (await call<{ n: number }>(actor, "select count(*)::int as n from rentals.occupancy_daily"))[0].n;
    for (const actor of [cast.staff, cast.admin, staffPayroll]) expect(await count(actor)).toBeGreaterThan(0);
    for (const actor of [cast.tenant, cast.employee, cast.caretaker, cast.hr, cast.payroll, cast.supervisor]) expect(await count(actor)).toBe(0);
    await expect(call("anon", "select 1 from rentals.occupancy_daily")).rejects.toThrow(/permission denied/);
    for (const actor of [...everyone, "anon" as const]) {
      await expect(call(actor, "insert into rentals.occupancy_daily (day, unit_id, property_id, status) values (current_date, $1, $2, 'occupied')", [unitOne, propertyA])).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.occupancy_daily set status = 'occupied'")).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.occupancy_daily")).rejects.toThrow(/permission denied/);
    }
  });
});

describe("rule 75, occupancy over a period, from the daily rows", () => {
  // March 2025, 31 days. Property A: unit X occupied all month; unit Y available 10 days, then occupied 21;
  // unit Z a draft all month (not on offer). Property B: one bed under maintenance all month.
  //   A: on offer 62 place-days, occupied 52, vacant 10    → 83.9%
  //   B: on offer 31, occupied 0, vacant 31                → 0.0%
  //   all: on offer 93, occupied 52, vacant 41             → 52 / 93 = 55.9%
  beforeAll(async () => {
    const [x, y, z, bed] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
    await db.sql.query(
      `insert into rentals.occupancy_daily (day, unit_id, bed_id, property_id, status)
       select d::date, $1::uuid, null::uuid, $5::uuid, 'occupied' from generate_series(date '2025-03-01', date '2025-03-31', interval '1 day') d
       union all select d::date, $2::uuid, null, $5::uuid, case when d::date <= date '2025-03-10' then 'available' else 'notice' end from generate_series(date '2025-03-01', date '2025-03-31', interval '1 day') d
       union all select d::date, $3::uuid, null, $5::uuid, 'draft' from generate_series(date '2025-03-01', date '2025-03-31', interval '1 day') d
       union all select d::date, null::uuid, $4::uuid, $6::uuid, 'maintenance' from generate_series(date '2025-03-01', date '2025-03-31', interval '1 day') d`,
      [x, y, z, bed, propertyA, propertyB],
    );
  });

  it("occupancy rate and vacant days, for all properties and for one", async () => {
    const all = await kpi(cast.staff, "occupancy_rate", "2025-03-01", "2025-03-31");
    expect(all.value).toBe(55.9);
    expect(all.detail).toEqual({ occupied_days: 52, offered_days: 93, days_recorded: 31 });
    expect(await value(cast.staff, "vacant_days", "2025-03-01", "2025-03-31")).toBe(41);
    expect(await value(cast.staff, "occupancy_rate", "2025-03-01", "2025-03-31", propertyA)).toBe(83.9);
    expect(await value(cast.staff, "vacant_days", "2025-03-01", "2025-03-31", propertyA)).toBe(10);
    expect(await value(cast.staff, "occupancy_rate", "2025-03-01", "2025-03-31", propertyB)).toBe(0);
    // The first ten days only: A on offer 20, occupied 10 → 50.0%.
    expect(await value(cast.staff, "occupancy_rate", "2025-03-01", "2025-03-10", propertyA)).toBe(50);
  });

  it("a period with nothing recorded has no rate, not a zero", async () => {
    const empty = await kpi(cast.staff, "occupancy_rate", "2024-03-01", "2024-03-31");
    expect(empty.value).toBeNull();
    expect(await value(cast.staff, "vacant_days", "2024-03-01", "2024-03-31")).toBeNull();
  });

  it("the occupancy report shows the same place-days (acceptance 8), and is for office staff only", async () => {
    const rows = await call(cast.staff, "select property, days_recorded, places, occupied, reserved, available, maintenance, not_offered, occupancy_percent::float8 as percent from rentals.report_occupancy_period('2025-03-01', '2025-03-31')");
    expect(rows).toEqual([
      { property: "Test Property A", days_recorded: 31, places: 62, occupied: 52, reserved: 0, available: 10, maintenance: 0, not_offered: 31, percent: 83.9 },
      { property: "Test Property B", days_recorded: 31, places: 31, occupied: 0, reserved: 0, available: 0, maintenance: 31, not_offered: 0, percent: 0 },
    ]);
    for (const actor of [cast.tenant, cast.employee, cast.caretaker, cast.hr, cast.payroll, cast.supervisor]) {
      await expect(call(actor, "select * from rentals.report_occupancy_period('2025-03-01', '2025-03-31')")).rejects.toThrow(/Reports are for office staff/);
    }
    await expect(call("anon", "select * from rentals.report_occupancy_period('2025-03-01', '2025-03-31')")).rejects.toThrow(/permission denied/);
    await expect(call(cast.staff, "select * from rentals.report_occupancy_period('2025-03-31', '2025-03-01')")).rejects.toThrow(/first and last day/);
  });
});

describe("rule 75, money KPIs, with hand-worked figures", () => {
  let chargesA: Awaited<ReturnType<typeof kitA.charges>>;
  const find = (type: string, due: string) => chargesA.find((charge) => charge.type === type && charge.due_date === due)!;

  beforeAll(async () => {
    chargesA = await kitA.charges(leaseA.leaseId);
    // Lease A pays: the deposit on 2026-01-16 (₱20,000), then ₱15,161.29 on 2026-02-10 for the January and February rent.
    await kitA.pay(leaseA.leaseId, 2 * RENT, { first: [find("deposit", "2026-01-16").id], paidOn: "2026-01-16" });
    await kitA.pay(leaseA.leaseId, 1_516_129, { first: [find("rent", "2026-01-16").id, find("rent", "2026-02-05").id], paidOn: "2026-02-10", method: "bank" });
    // The records were made today; give them the dates they would have had.
    await backdated(db, async () => {
      await db.sql.query("update rentals.charges set created_at = timestamptz '2026-01-16 02:00+00'");
      await db.sql.query("update rentals.deposit_transactions set created_at = timestamptz '2026-01-16 03:00+00'");
      await db.sql.query(
        `update rentals.payment_allocations a set created_at = case when p.paid_on = date '2026-01-16' then timestamptz '2026-01-16 03:00+00' else timestamptz '2026-02-10 03:00+00' end
         from rentals.payments p where p.id = a.payment_id`);
    });
  });

  it("the charges are the ones worked out by hand", () => {
    expect(chargesA.map((charge) => [charge.type, charge.due_date, charge.amount])).toEqual([
      ["rent", "2026-01-16", 516_129], ["advance", "2026-01-16", 1_000_000], ["deposit", "2026-01-16", 2_000_000],
      ["rent", "2026-02-05", 1_000_000], ["rent", "2026-03-05", 1_000_000], ["rent", "2026-04-05", 500_000],
    ]);
  });

  it("rent billed: the rent charges due in the period", async () => {
    // Two leases with the same terms, one per property.
    expect(await value(cast.staff, "rent_billed", "2026-02-01", "2026-02-28", propertyA)).toBe(1_000_000);
    expect(await value(cast.staff, "rent_billed", "2026-02-01", "2026-02-28")).toBe(2_000_000);
    // Quarter 1: 516,129 + 1,000,000 + 1,000,000 = 2,516,129 per lease.
    expect(await value(cast.staff, "rent_billed", "2026-01-01", "2026-03-31", propertyA)).toBe(2_516_129);
    expect(await value(cast.staff, "rent_billed", "2026-01-01", "2026-03-31")).toBe(5_032_258);
    expect(await value(cast.staff, "rent_billed", "2025-01-01", "2025-12-31")).toBe(0);
  });

  it("rent collected: money received in the period that went to rent; a deposit is not rent", async () => {
    expect(await value(cast.staff, "rent_collected", "2026-01-01", "2026-01-31")).toBe(0);
    expect(await value(cast.staff, "rent_collected", "2026-02-01", "2026-02-28")).toBe(1_516_129);
    expect(await value(cast.staff, "rent_collected", "2026-02-01", "2026-02-28", propertyA)).toBe(1_516_129);
    expect(await value(cast.staff, "rent_collected", "2026-02-01", "2026-02-28", propertyB)).toBe(0);
    expect(await value(cast.staff, "rent_collected", "2026-02-11", "2026-02-28")).toBe(0);
  });

  it("collection rate: collected over billed, to one decimal; nothing billed gives no rate", async () => {
    // February, property A: 1,516,129 / 1,000,000 = 151.6% (January's rent was paid in February).
    const february = await kpi(cast.staff, "collection_rate", "2026-02-01", "2026-02-28", propertyA);
    expect(february.value).toBe(151.6);
    expect(february.detail).toEqual({ rent_collected: 1_516_129, rent_billed: 1_000_000 });
    // Quarter 1, property A: 1,516,129 / 2,516,129 = 60.26% → 60.3%.
    expect(await value(cast.staff, "collection_rate", "2026-01-01", "2026-03-31", propertyA)).toBe(60.3);
    // Quarter 1, all: 1,516,129 / 5,032,258 = 30.13% → 30.1%.
    expect(await value(cast.staff, "collection_rate", "2026-01-01", "2026-03-31")).toBe(30.1);
    expect(await value(cast.staff, "collection_rate", "2025-01-01", "2025-12-31")).toBeNull();
  });

  it("the collections report shows the same rent (acceptance 8): its rent column adds up to the KPI", async () => {
    const rows = await call<{ paid_on: string; method: string; amount: number; net: number; rent: number }>(cast.staff,
      "select paid_on::text, method, amount_centavos::int as amount, net_centavos::int as net, rent_centavos::int as rent from rentals.report_collections_detail('2026-01-01', '2026-03-31')");
    expect(rows).toEqual([
      { paid_on: "2026-01-16", method: "cash", amount: 2_000_000, net: 2_000_000, rent: 0 },
      { paid_on: "2026-02-10", method: "bank", amount: 1_516_129, net: 1_516_129, rent: 1_516_129 },
    ]);
    expect(rows.reduce((sum, row) => sum + row.rent, 0)).toBe(await value(cast.staff, "rent_collected", "2026-01-01", "2026-03-31"));
    for (const actor of [cast.tenant, cast.employee, cast.caretaker, cast.hr, cast.payroll, cast.supervisor]) {
      await expect(call(actor, "select * from rentals.report_collections_detail('2026-01-01', '2026-03-31')")).rejects.toThrow(/Reports are for office staff/);
    }
    await expect(call("anon", "select * from rentals.report_collections_detail('2026-01-01', '2026-03-31')")).rejects.toThrow(/permission denied/);
  });

  it("arrears and aging, as of the end of the period", async () => {
    // As of 2026-01-31, lease A: due before then 516,129 + 1,000,000 + 2,000,000 = 3,516,129; paid by then 2,000,000.
    // Past due 1,516,129, all 15 days old. Lease B paid nothing: 3,516,129.
    const january = await kpi(cast.staff, "arrears", "2026-01-01", "2026-01-31", propertyA);
    expect(january.value).toBe(1_516_129);
    expect(january.detail).toEqual({ as_of: "2026-01-31", days_1_30: 1_516_129, days_31_60: 0, days_61_90: 0, over_90: 0 });
    expect(await value(cast.staff, "arrears", "2026-01-01", "2026-01-31")).toBe(1_516_129 + 3_516_129);
    // As of 2026-02-28, lease A: February's rent fell due and both rents were paid; the advance is still owed, 43 days old.
    const february = await kpi(cast.staff, "arrears", "2026-02-01", "2026-02-28", propertyA);
    expect(february.value).toBe(1_000_000);
    expect(february.detail).toEqual({ as_of: "2026-02-28", days_1_30: 0, days_31_60: 1_000_000, days_61_90: 0, over_90: 0 });
    // Before the lease began there was nothing.
    expect(await value(cast.staff, "arrears", "2025-12-01", "2025-12-31")).toBe(0);
  });

  it("arrears today equal the arrears aging report (the same number on both screens)", async () => {
    // Lease A today: everything is due; 6,016,129 charged, 3,516,129 paid → 2,500,000, all over 90 days.
    const now = await kpi(cast.staff, "arrears", today, today, propertyA);
    expect(now.value).toBe(2_500_000);
    expect(now.detail).toMatchObject({ as_of: today, over_90: 2_500_000, days_1_30: 0 });
    const report = await call<{ total: number }>(cast.staff, "select sum(total_centavos)::int as total from rentals.report_arrears()");
    expect((await kpi(cast.staff, "arrears", today, today)).value).toBe(report[0].total);
    expect(report[0].total).toBe(2_500_000 + 6_016_129);
  });

  it("deposit liability, as of the end of the period, equals the deposit report today", async () => {
    expect(await value(cast.staff, "deposit_liability", "2025-12-01", "2025-12-31")).toBe(0);
    expect(await value(cast.staff, "deposit_liability", "2026-01-01", "2026-01-31")).toBe(2_000_000);
    expect(await value(cast.staff, "deposit_liability", "2026-01-01", "2026-01-31", propertyB)).toBe(0);
    const report = await call<{ held: number }>(cast.staff, "select sum(held_centavos)::int as held from rentals.report_deposit_liability()");
    expect(await value(cast.staff, "deposit_liability", today, today)).toBe(report[0].held);
  });

  it("revenue per available unit: rent collected over the average number of places on offer", async () => {
    // February 2026, 28 days recorded, two places on offer every day: 56 place-days, average 2 places.
    // 1,516,129 / 2 = 758,064.5 → ₱7,580.65.
    await db.sql.query(
      `insert into rentals.occupancy_daily (day, unit_id, property_id, status)
       select d::date, u.id, $1::uuid, 'occupied' from generate_series(date '2026-02-01', date '2026-02-28', interval '1 day') d, (values ($2::uuid), ($3::uuid)) as u(id)`,
      [propertyA, randomUUID(), randomUUID()]);
    const answer = await kpi(cast.staff, "revenue_per_available_unit", "2026-02-01", "2026-02-28");
    expect(answer.value).toBe(758_065);
    expect(answer.detail).toEqual({ rent_collected: 1_516_129, offered_days: 56, days_recorded: 28 });
    expect(await value(cast.staff, "revenue_per_available_unit", "2024-02-01", "2024-02-29")).toBeNull();
  });
});

describe("rule 75, expenses and net operating income; payroll cost stays with the admin and payroll", () => {
  beforeAll(async () => {
    const record = (actor: Actor, date: string, property: string | null, category: string, amount: number) =>
      call<{ id: string }>(actor, "select rentals.record_expense($1, $2, $3, $4, 'Test expense', null) as id", [date, property, category, amount]).then((rows) => rows[0].id);
    await record(cast.staff, "2026-02-03", propertyA, "utilities", 300_000);
    await record(cast.staff, "2026-02-20", null, "supplies", 200_000);
    await record(cast.admin, "2026-02-28", null, "payroll", 400_000);
    const wrong = await record(cast.staff, "2026-02-21", propertyA, "other", 99_900);
    await call(cast.admin, "select rentals.void_expense($1, 'Typed twice')", [wrong]);
    await record(cast.staff, "2026-03-01", propertyA, "taxes", 70_000);
  });

  it("expenses by category: office staff get it without payroll; the admin and a payroll officer who is office staff get all of it", async () => {
    // February 2026: utilities 300,000 + supplies 200,000 = 500,000; with payroll 900,000. The void one is left out.
    const staff = await kpi(cast.staff, "expenses_by_category", "2026-02-01", "2026-02-28");
    expect(staff.value).toBe(500_000);
    expect(staff.detail).toEqual({ by_category: { utilities: 300_000, supplies: 200_000 }, payroll_included: false });
    expect(JSON.stringify(staff)).not.toMatch(/payroll"|400000/);
    for (const actor of [cast.admin, staffPayroll]) {
      const full = await kpi(actor, "expenses_by_category", "2026-02-01", "2026-02-28");
      expect(full.value).toBe(900_000);
      expect(full.detail).toEqual({ by_category: { utilities: 300_000, supplies: 200_000, payroll: 400_000 }, payroll_included: true });
    }
    expect(await value(cast.staff, "expenses_by_category", "2026-02-01", "2026-02-28", propertyA)).toBe(300_000);
    expect(await value(cast.staff, "expenses_by_category", "2026-01-01", "2026-03-31")).toBe(570_000);
    expect(await value(cast.staff, "expenses_by_category", "2025-02-01", "2025-02-28")).toBe(0);
  });

  it("net operating income = rent collected - every expense; it would give payroll cost away, so office staff are refused", async () => {
    // February 2026: 1,516,129 - 900,000 = 616,129.
    const noi = await kpi(cast.admin, "net_operating_income", "2026-02-01", "2026-02-28");
    expect(noi.value).toBe(616_129);
    expect(noi.detail).toEqual({ rent_collected: 1_516_129, expenses: 900_000 });
    // January: nothing collected as rent, nothing spent. March: 0 - 70,000.
    expect(await value(cast.admin, "net_operating_income", "2026-01-01", "2026-01-31")).toBe(0);
    expect(await value(cast.admin, "net_operating_income", "2026-03-01", "2026-03-31")).toBe(-70_000);
    for (const actor of [cast.staff, cast.caretaker, cast.tenant, cast.employee, cast.hr, cast.payroll, cast.supervisor]) {
      await expect(kpi(actor, "net_operating_income", "2026-02-01", "2026-02-28")).rejects.toThrow(/not for your role/);
    }
  });

  it("payroll cost ratio = payroll expenses over rent collected; for payroll and the admin only", async () => {
    // February 2026: 400,000 / 1,516,129 = 26.38% → 26.4%.
    for (const actor of [cast.admin, cast.payroll, staffPayroll]) {
      const ratio = await kpi(actor, "payroll_cost_ratio", "2026-02-01", "2026-02-28");
      expect(ratio.value).toBe(26.4);
      // The answer carries the ratio and nothing it is made of.
      expect(ratio.detail).toEqual({});
    }
    expect(await value(cast.admin, "payroll_cost_ratio", "2026-01-01", "2026-01-31")).toBeNull();
    for (const actor of [cast.staff, cast.caretaker, cast.tenant, cast.employee, cast.hr, cast.supervisor]) {
      await expect(kpi(actor, "payroll_cost_ratio", "2026-02-01", "2026-02-28")).rejects.toThrow(/not for your role/);
    }
  });
});

describe("rule 75, days to rent, leads funnel and maintenance", () => {
  it("average days to rent: from the day the place became available to the day its lease was activated", async () => {
    // Both leases were activated today. Unit A became available 12 days ago, unit B 4 days ago: (12 + 4) / 2 = 8.0.
    await backdated(db, async () => {
      await db.sql.query("update rentals.status_log set created_at = now() - interval '20 days' where unit_id in ($1, $2) and new_status = 'draft'", [leaseA.unit, leaseB.unit]);
      await db.sql.query("update rentals.status_log set created_at = now() - interval '12 days' where unit_id = $1 and new_status = 'available'", [leaseA.unit]);
      await db.sql.query("update rentals.status_log set created_at = now() - interval '4 days' where unit_id = $1 and new_status = 'available'", [leaseB.unit]);
    });
    const all = await kpi(cast.staff, "avg_days_to_rent", today, today);
    expect(all.value).toBe(8);
    expect(all.detail).toEqual({ leases: 2 });
    expect(await value(cast.staff, "avg_days_to_rent", today, today, propertyA)).toBe(12);
    expect(await value(cast.staff, "avg_days_to_rent", today, today, propertyB)).toBe(4);
    expect(await value(cast.staff, "avg_days_to_rent", "2026-02-01", "2026-02-28")).toBeNull();
  });

  it("inquiry to viewing, viewing to application and application to lease rates", async () => {
    const unit = leaseA.unit;
    const inquiry = async (name: string) => (await one<{ id: string }>("insert into rentals.inquiries (name, mobile, unit_id) values ($1, '0917 000 0000', $2) returning id", [name, unit])).id;
    const [first, second, third] = [await inquiry("Test Lead 1"), await inquiry("Test Lead 2"), await inquiry("Test Lead 3")];
    await inquiry("Test Lead 4");
    const slot = (await one<{ id: string }>("insert into rentals.viewing_slots (property_id, starts_at, ends_at, capacity) values ($1, now() + interval '1 day', now() + interval '1 day 1 hour', 5) returning id", [propertyA])).id;
    await backdated(db, () => db.sql.query("insert into rentals.viewings (inquiry_id, slot_id, status) values ($1, $4, 'done'), ($2, $4, 'booked'), ($3, $4, 'cancelled')", [first, second, third, slot]));
    // One more application, which did not become a lease, from the first lead.
    const applicant = await kitA.person();
    const extra = await kitA.applyFor(applicant, await kitA.unitForRent());
    await backdated(db, () => db.sql.query("update rentals.applications set inquiry_id = $2 where id = $1", [extra, first]));

    // 4 inquiries, 2 with a viewing that was not cancelled: 50.0%.
    const viewing = await kpi(cast.staff, "inquiry_to_viewing_rate", today, today);
    expect(viewing.value).toBe(50);
    expect(viewing.detail).toEqual({ inquiries: 4, with_viewing: 2 });
    // Of those 2, 1 applied: 50.0%.
    const applied = await kpi(cast.staff, "viewing_to_application_rate", today, today);
    expect(applied.value).toBe(50);
    expect(applied.detail).toEqual({ with_viewing: 2, with_application: 1 });
    // 3 applications today (two became leases, one did not): 66.7%.
    const leased = await kpi(cast.staff, "application_to_lease_rate", today, today);
    expect(leased.value).toBe(66.7);
    expect(leased.detail).toEqual({ applications: 3, with_lease: 2 });
    // Property B had no inquiry: no rate. Its one application became a lease.
    expect(await value(cast.staff, "inquiry_to_viewing_rate", today, today, propertyB)).toBeNull();
    expect(await value(cast.staff, "application_to_lease_rate", today, today, propertyB)).toBe(100);
  });

  it("average ticket resolution time and open blocking tickets", async () => {
    const open = async (blocking: boolean) => (await call<{ id: string }>(cast.staff, "select rentals.open_ticket($1, null, 'Leaking tap', '', $2, null, null, null) as id", [leaseA.unit, blocking]))[0].id;
    const [quick, slow] = [await open(false), await open(false)];
    await open(true);
    await call(cast.staff, "select rentals.resolve_ticket($1, 'Fixed', null, null)", [quick]);
    await call(cast.staff, "select rentals.resolve_ticket($1, 'Fixed', null, null)", [slow]);
    // One took 6 hours, the other 30: (6 + 30) / 2 = 18.0 hours.
    await backdated(db, async () => {
      await db.sql.query("update rentals.maintenance_tickets set created_at = closed_at - interval '6 hours' where id = $1", [quick]);
      await db.sql.query("update rentals.maintenance_tickets set created_at = closed_at - interval '30 hours' where id = $1", [slow]);
    });
    const time = await kpi(cast.staff, "avg_ticket_resolution_hours", today, today);
    expect(time.value).toBe(18);
    expect(time.detail).toEqual({ tickets: 2 });
    expect(await value(cast.staff, "avg_ticket_resolution_hours", "2026-02-01", "2026-02-28")).toBeNull();
    expect(await value(cast.staff, "open_blocking_tickets", today, today)).toBe(1);
    expect(await value(cast.staff, "open_blocking_tickets", today, today, propertyB)).toBe(0);
    // As of a day before the ticket was opened there was none.
    expect(await value(cast.staff, "open_blocking_tickets", "2026-02-01", "2026-02-28")).toBe(0);
  });
});

describe("rule 75, HR KPIs, for hr, payroll and the admin", () => {
  // The week of Monday 2026-03-02, shift 08:00 to 17:00 with an hour's break (480 minutes).
  //   Worker (property A): Mon on time; Tue in at 08:30 (late); Wed out at 19:00 with 90 minutes of overtime approved;
  //                        Thu absent; Fri on approved leave.
  //   Colleague (no property): Mon on time.
  //   scheduled days that count: 4 + 1 = 5; attended 3 + 1 = 4 → 80.0%; late 1 of 4 → 25.0%
  //   property A alone: 3 of 4 → 75.0%; late 1 of 3 → 33.3%
  //   overtime 90 minutes = 1.5 h; leave 1 day; headcount 2 (both hired 2026-01-05)
  beforeAll(async () => {
    const kit = hrKit(db, cast);
    const worker = await kit.employee({ name: "Test Worker", property: propertyA });
    const colleague = await kit.employee({ name: "Test Colleague" });
    const [{ id: shift }] = await call<{ id: string }>(cast.hr, "select rentals.save_shift(null, 'Day', '08:00', '17:00', 60) as id");
    const [{ id: leaveType }] = await call<{ id: string }>(cast.hr, "select rentals.save_leave_type(null, 'Paid (test)', 5, true, false) as id");
    await backdated(db, async () => {
      for (const [employee, days] of [[worker, ["02", "03", "04", "05", "06"]], [colleague, ["02"]]] as const) {
        for (const day of days) {
          await db.sql.query("insert into rentals.schedules (employee_id, work_date, shift_id, start_time, end_time, break_minutes) values ($1, $2, $3, '08:00', '17:00', 60)", [employee, `2026-03-${day}`, shift]);
        }
      }
      const attend = (employee: string, day: string, timeIn: string, timeOut: string) =>
        db.sql.query("insert into rentals.attendance (employee_id, work_date, clock_in, clock_out, effective_in, effective_out) values ($1, $2, $3, $4, $3, $4)", [employee, day, manilaInstant(day, timeIn), manilaInstant(day, timeOut)]);
      await attend(worker, "2026-03-02", "08:00", "17:00");
      await attend(worker, "2026-03-03", "08:30", "17:00");
      await attend(worker, "2026-03-04", "08:00", "19:00");
      await attend(colleague, "2026-03-02", "07:55", "17:00");
      await db.sql.query("insert into rentals.overtime_requests (employee_id, work_date, minutes, reason, status, decided_at) values ($1, '2026-03-04', 90, 'Made up for the test', 'approved', now())", [worker]);
      await db.sql.query(
        "insert into rentals.leave_requests (employee_id, leave_type_id, start_date, end_date, leave_dates, status, decided_at) values ($1, $2, '2026-03-06', '2026-03-06', '{2026-03-06}', 'approved', now())",
        [worker, leaveType]);
    });
  });

  it("attendance rate, late rate, overtime hours, leave days taken and headcount", async () => {
    for (const actor of [cast.hr, cast.payroll, cast.admin]) {
      const attendance = await kpi(actor, "attendance_rate", "2026-03-01", "2026-03-31");
      expect(attendance.value).toBe(80);
      expect(attendance.detail).toEqual({ attended_days: 4, scheduled_days: 5 });
      const late = await kpi(actor, "late_rate", "2026-03-01", "2026-03-31");
      expect(late.value).toBe(25);
      expect(late.detail).toEqual({ late_days: 1, attended_days: 4 });
      expect(await value(actor, "overtime_hours", "2026-03-01", "2026-03-31")).toBe(1.5);
      expect(await value(actor, "leave_days_taken", "2026-03-01", "2026-03-31")).toBe(1);
      expect(await value(actor, "headcount", "2026-03-01", "2026-03-31")).toBe(2);
    }
    expect(await value(cast.hr, "attendance_rate", "2026-03-01", "2026-03-31", propertyA)).toBe(75);
    expect(await value(cast.hr, "late_rate", "2026-03-01", "2026-03-31", propertyA)).toBe(33.3);
    expect(await value(cast.hr, "headcount", "2026-03-01", "2026-03-31", propertyA)).toBe(1);
    // Before anyone was hired; a month with no schedule.
    expect(await value(cast.hr, "headcount", "2025-12-01", "2025-12-31")).toBe(0);
    expect(await value(cast.hr, "attendance_rate", "2026-04-01", "2026-04-30")).toBeNull();
    expect(await value(cast.hr, "overtime_hours", "2026-04-01", "2026-04-30")).toBe(0);
    expect(await value(cast.hr, "leave_days_taken", "2026-03-06", "2026-03-06")).toBe(1);
    expect(await value(cast.hr, "leave_days_taken", "2026-03-07", "2026-03-31")).toBe(0);
  });

  it("no HR KPI answer names anyone or carries a pay figure", async () => {
    for (const key of ["headcount", "attendance_rate", "late_rate", "leave_days_taken", "overtime_hours", "payroll_cost_ratio"] as const) {
      const text = JSON.stringify(await kpi(cast.admin, key, "2026-03-01", "2026-03-31"));
      expect(text).not.toMatch(/Test Worker|Test Colleague|rate_centavos|sss|tin|bank/i);
    }
  });

  it("office staff, a supervisor, a caretaker, an employee and a tenant are refused every HR KPI", async () => {
    for (const key of ["headcount", "attendance_rate", "late_rate", "leave_days_taken", "overtime_hours"] as const) {
      for (const actor of [cast.staff, cast.supervisor, cast.caretaker, cast.employee, cast.tenant]) {
        await expect(kpi(actor, key, "2026-03-01", "2026-03-31"), key).rejects.toThrow(/not for your role/);
      }
    }
  });
});

describe("rules 76 and 78: targets", () => {
  const set = (actor: Actor, key: string, property: string | null, month: string, target: number | null, note = "") =>
    call<{ id: string }>(actor, "select rentals.set_kpi_target($1, $2, $3, $4, $5) as id", [key, property, month, target, note]).then((rows) => rows[0].id);
  const targetOf = async (key: KpiKey, from: string, to: string, property: string | null = null) => (await kpi(cast.admin, key, from, to, property)).target;

  it("targets start empty", async () => {
    expect(await db.sql.query("select 1 from rentals.kpi_targets")).toEqual([]);
    expect(await targetOf("occupancy_rate", "2026-02-01", "2026-02-28")).toBeNull();
  });

  it("the admin sets a target from a month on; a changed target is a new row and the old one stays", async () => {
    const first = await set(cast.admin, "occupancy_rate", null, "2026-01-15", 90, "Test target");
    expect(await one("select kpi_key, property_id, effective_month::text, value::float8 as value, note, created_by from rentals.kpi_targets where id = $1", [first]))
      .toEqual({ kpi_key: "occupancy_rate", property_id: null, effective_month: "2026-01-01", value: 90, note: "Test target", created_by: cast.admin.id });
    await set(cast.admin, "occupancy_rate", null, "2026-06-01", 95);
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.kpi_targets where kpi_key = 'occupancy_rate'")).n).toBe(2);
    expect(await targetOf("occupancy_rate", "2025-12-01", "2025-12-31")).toBeNull();
    expect(await targetOf("occupancy_rate", "2026-02-01", "2026-02-28")).toBe(90);
    expect(await targetOf("occupancy_rate", "2026-07-01", "2026-07-31")).toBe(95);
    // A year takes the target in force at its end.
    expect(await targetOf("occupancy_rate", "2026-01-01", "2026-12-31")).toBe(95);
  });

  it("a second target for the same month replaces the first without removing it; an empty value ends the target", async () => {
    await set(cast.admin, "occupancy_rate", null, "2026-06-01", 96);
    expect(await targetOf("occupancy_rate", "2026-07-01", "2026-07-31")).toBe(96);
    await set(cast.admin, "occupancy_rate", null, "2026-09-01", null);
    expect(await targetOf("occupancy_rate", "2026-10-01", "2026-10-31")).toBeNull();
    expect(await targetOf("occupancy_rate", "2026-08-01", "2026-08-31")).toBe(96);
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.kpi_targets where kpi_key = 'occupancy_rate'")).n).toBe(4);
  });

  it("a target for one property and a target for all properties are separate; money targets are centavos", async () => {
    expect(await targetOf("occupancy_rate", "2026-02-01", "2026-02-28", propertyA)).toBeNull();
    await set(cast.admin, "rent_collected", propertyA, "2026-02-01", 150_000_000);
    expect(await targetOf("rent_collected", "2026-02-01", "2026-02-28", propertyA)).toBe(150_000_000);
    expect(await targetOf("rent_collected", "2026-02-01", "2026-02-28")).toBeNull();
    expect(await targetOf("rent_collected", "2026-02-01", "2026-02-28", propertyB)).toBeNull();
  });

  it("refuses an unknown KPI, an unknown property, a percent out of range and a negative count", async () => {
    await expect(set(cast.admin, "profit", null, "2026-01-01", 1)).rejects.toThrow(/Choose a KPI/);
    await expect(set(cast.admin, "occupancy_rate", randomUUID(), "2026-01-01", 1)).rejects.toThrow(/property was not found/);
    await expect(set(cast.admin, "occupancy_rate", null, "2026-01-01", 1001)).rejects.toThrow(/0 to 1000/);
    await expect(set(cast.admin, "headcount", null, "2026-01-01", -1)).rejects.toThrow(/cannot be negative/);
    expect(await set(cast.admin, "net_operating_income", null, "2026-01-01", -5_000_000)).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("only the admin sets a target (SPEC §4); everyone else is refused", async () => {
    for (const actor of [cast.tenant, cast.employee, cast.caretaker, cast.staff, cast.hr, cast.payroll, cast.supervisor, staffPayroll]) {
      await expect(set(actor, "occupancy_rate", null, "2026-01-01", 50)).rejects.toThrow(/Only the admin sets KPI targets/);
    }
    await expect(set("anon", "occupancy_rate", null, "2026-01-01", 50)).rejects.toThrow(/permission denied/);
  });

  it("rule 78: every target is written to the audit log, with the value before and after", async () => {
    const rows = await db.sql.query<{ actor_id: string; before: { value: number | null }; after: Record<string, unknown> }>(
      "select actor_id, before, after from rentals.audit_log where action = 'kpi_target.set' and after ->> 'kpi_key' = 'occupancy_rate' order by created_at, (after ->> 'value')::numeric nulls last");
    expect(rows).toHaveLength(4);
    expect(rows.map((row) => [row.before.value, row.after.value])).toEqual([[null, 90], [90, 95], [95, 96], [96, null]]);
    expect(rows.every((row) => row.actor_id === cast.admin.id)).toBe(true);
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.audit_log where action = 'kpi_target.set'")).n).toBe((await one<{ n: number }>("select count(*)::int as n from rentals.kpi_targets")).n);
  });

  it("row policy on kpi_targets, per role: a person reads the targets of the KPIs they may see", async () => {
    await set(cast.admin, "headcount", null, "2026-01-01", 12);
    await set(cast.admin, "payroll_cost_ratio", null, "2026-01-01", 30);
    const seen = async (actor: Actor) => (await call<{ kpi_key: string }>(actor, "select distinct kpi_key from rentals.kpi_targets order by 1")).map((row) => row.kpi_key);
    expect(await seen(cast.admin)).toEqual(["headcount", "net_operating_income", "occupancy_rate", "payroll_cost_ratio", "rent_collected"]);
    expect(await seen(staffPayroll)).toEqual(await seen(cast.admin));
    expect(await seen(cast.staff)).toEqual(["occupancy_rate", "rent_collected"]);
    expect(await seen(cast.hr)).toEqual(["headcount"]);
    expect(await seen(cast.payroll)).toEqual(["headcount", "payroll_cost_ratio"]);
    for (const actor of [cast.tenant, cast.employee, cast.caretaker, cast.supervisor]) expect(await seen(actor)).toEqual([]);
    await expect(call("anon", "select 1 from rentals.kpi_targets")).rejects.toThrow(/permission denied/);
  });

  it("nobody writes kpi_targets directly, and a row is never changed or removed", async () => {
    for (const actor of [...everyone, "anon" as const]) {
      await expect(call(actor, "insert into rentals.kpi_targets (kpi_key, effective_month, value) values ('occupancy_rate', date '2026-01-01', 1)")).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.kpi_targets set value = 1")).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.kpi_targets")).rejects.toThrow(/permission denied/);
    }
    await expect(db.sql.query("update rentals.kpi_targets set value = 1")).rejects.toThrow(/append-only/);
    await expect(db.sql.query("delete from rentals.kpi_targets")).rejects.toThrow(/append-only/);
    await expect(db.sql.query("truncate rentals.kpi_targets")).rejects.toThrow(/append-only/);
  });
});

describe("rule 70: the scheduled route reads the same functions", () => {
  it("the privileged source gives the same figures as a person gets, payroll included", async () => {
    const requests = (["occupancy_rate", "rent_billed", "rent_collected", "collection_rate", "arrears", "expenses_by_category", "net_operating_income", "headcount"] as const)
      .map((key) => ({ key, from: "2026-02-01", to: "2026-02-28" }));
    const system = await kpiBatch(asSystem(db.sql), requests);
    expect(system).not.toBeNull();
    for (const answer of system!) {
      const person = await kpi(cast.admin, answer.key, answer.from, answer.to);
      expect({ value: answer.value, detail: answer.detail, target: answer.target }, answer.key).toEqual({ value: person.value, detail: person.detail, target: person.target });
    }
    expect(system!.find((answer) => answer.key === "expenses_by_category")!.value).toBe(900_000);
  });
});
