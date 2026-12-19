import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JOBS, runJobs } from "@/lib/cron/jobs";
import { checkKpiAlerts } from "@/lib/kpi/alerts";
import { emailWeeklySummary } from "@/lib/kpi/weekly";
import { createCast, createTestDb, type Actor, type TestDb } from "../helpers/db";
import { createHrCast, hrKit, type HrCast } from "../helpers/hr";
import { makeProperty } from "../helpers/inventory";
import { leasing } from "../helpers/leasing";
import { fakeEmail } from "../helpers/people";

/**
 * Build step 23: KPI settings (rule 78), alerts (rule 79), chart notes
 * (rule 80), the weekly summary and who sees what (rule 81). Every name and
 * figure here is made up for the test.
 */

let db: TestDb;
let cast: HrCast;
let staffPayroll: { id: string };
let property: string;
let everyone: Actor[];
let thisMonth: string;
let lastMonth: string;

const call = <T = Record<string, unknown>>(actor: Actor, text: string, params: unknown[] = []) => db.as(actor, (run) => run<T>(text, params));
const one = async <T = Record<string, unknown>>(text: string, params: unknown[] = []) => (await db.sql.query<T>(text, params))[0];
const count = async (text: string, params: unknown[] = []) => (await one<{ n: number }>(`select count(*)::int as n from ${text}`, params)).n;
const level = (actor: Actor, key: string, below: number | null, above: number | null) => call(actor, "select rentals.set_kpi_alert_level($1, $2, $3)", [key, below, above]);
const levels = async () => (await one<{ value: Record<string, unknown> }>("select value from rentals.kpi_settings where key = 'alert_levels'")).value;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createHrCast(db, await createCast(db));
  staffPayroll = { id: await db.createUser("staff.payroll@example.test", { role: "staff", hrRole: "payroll" }) };
  everyone = [cast.tenant, cast.employee, cast.caretaker, cast.staff, cast.admin, cast.hr, cast.payroll, cast.supervisor, staffPayroll];
  property = await makeProperty(db, "Test Property A");
  // Headcount 2: two active employee records, both hired 2026-01-05.
  const kit = hrKit(db, cast);
  await kit.employee({ name: "Test Worker" });
  await kit.employee({ name: "Test Colleague" });
  // The lease of tests/helpers/leasing.ts, in the past: rent for February 1,000,000 centavos, due 2026-02-05.
  await leasing(db, cast, property).activeLease(undefined, "2026-01-16", "2026-04-15");
  thisMonth = (await one<{ d: string }>("select date_trunc('month', rentals.manila_today())::date::text as d")).d;
  lastMonth = (await one<{ d: string }>("select (date_trunc('month', rentals.manila_today()) - interval '1 month')::date::text as d")).d;
});
afterAll(() => db.close());

describe("rule 78: kpi_settings", () => {
  it("starts with no alert levels and the weekly summary on", async () => {
    expect(await db.sql.query("select key, value from rentals.kpi_settings order by key")).toEqual([
      { key: "alert_levels", value: {} },
      { key: "weekly_summary", value: true },
    ]);
  });

  it("row policy on kpi_settings, per role: the admin reads it, every other role gets no rows, a visitor is refused", async () => {
    expect(await call(cast.admin, "select key from rentals.kpi_settings order by key")).toHaveLength(2);
    for (const actor of everyone.filter((actor) => actor !== cast.admin)) expect(await call(actor, "select key from rentals.kpi_settings")).toEqual([]);
    await expect(call("anon", "select key from rentals.kpi_settings")).rejects.toThrow(/permission denied/);
  });

  it("nobody writes kpi_settings directly, the admin included", async () => {
    for (const actor of [...everyone, "anon" as const]) {
      await expect(call(actor, "insert into rentals.kpi_settings (key, value) values ('x', 'true')")).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.kpi_settings set value = 'false'")).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.kpi_settings")).rejects.toThrow(/permission denied/);
    }
  });

  it("only the admin changes a setting; every other role is refused by the functions", async () => {
    for (const actor of everyone.filter((actor) => actor !== cast.admin)) {
      await expect(level(actor, "headcount", null, 1)).rejects.toThrow(/Only the admin changes KPI settings/);
      await expect(call(actor, "select rentals.set_kpi_weekly_summary(false)")).rejects.toThrow(/Only the admin changes KPI settings/);
    }
    await expect(level("anon", "headcount", null, 1)).rejects.toThrow(/permission denied/);
    await expect(call("anon", "select rentals.set_kpi_weekly_summary(false)")).rejects.toThrow(/permission denied/);
    expect(await levels()).toEqual({});
  });

  it("an alert level is checked: a real KPI, in range, not negative unless money, below lower than above", async () => {
    await expect(level(cast.admin, "profit", 1, null)).rejects.toThrow(/Choose a KPI/);
    await expect(level(cast.admin, "occupancy_rate", -1, null)).rejects.toThrow(/cannot be negative/);
    await expect(level(cast.admin, "occupancy_rate", 90, 90)).rejects.toThrow(/must be lower/);
    await expect(level(cast.admin, "occupancy_rate", 1e16, null)).rejects.toThrow(/out of range/);
    await level(cast.admin, "net_operating_income", -500000, null); // a money figure may be negative
    expect(await levels()).toEqual({ net_operating_income: { below: -500000 } });
    await level(cast.admin, "net_operating_income", null, null);
    expect(await levels()).toEqual({});
  });

  it("each change is written to the audit log once, with the value before and after; saving the same value again writes nothing", async () => {
    const before = await count("rentals.audit_log where action = 'kpi_settings.changed'");
    await level(cast.admin, "occupancy_rate", 80, null);
    await level(cast.admin, "occupancy_rate", 80, null);
    await level(cast.admin, "occupancy_rate", 85, 99);
    await call(cast.admin, "select rentals.set_kpi_weekly_summary(false)");
    await call(cast.admin, "select rentals.set_kpi_weekly_summary(false)");
    await call(cast.admin, "select rentals.set_kpi_weekly_summary(true)");
    const rows = await db.sql.query<{ actor_id: string; record_id: string; before: unknown; after: unknown }>(
      "select actor_id, record_id, before, after from rentals.audit_log where action = 'kpi_settings.changed' order by created_at, id offset $1", [before]);
    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.actor_id === cast.admin.id)).toBe(true);
    const sorted = rows.map((row) => JSON.stringify([row.record_id, row.before, row.after])).sort();
    expect(sorted).toEqual([
      JSON.stringify(["alert_levels", { occupancy_rate: null }, { occupancy_rate: { below: 80 } }]),
      JSON.stringify(["alert_levels", { occupancy_rate: { below: 80 } }, { occupancy_rate: { above: 99, below: 85 } }]),
      JSON.stringify(["weekly_summary", { value: false }, { value: true }]),
      JSON.stringify(["weekly_summary", { value: true }, { value: false }]),
    ].sort());
    await level(cast.admin, "occupancy_rate", null, null);
    expect(await levels()).toEqual({});
  });
});

describe("rule 79: alerts", () => {
  const email = fakeEmail();

  it("with no alert levels set, the check writes nothing", async () => {
    expect(await checkKpiAlerts(db.sql, new Date(), { email: email.provider })).toBe(0);
    expect(await count("rentals.kpi_alerts")).toBe(0);
  });

  it("the check itself cannot be called by anyone signed in", async () => {
    for (const actor of [...everyone, "anon" as const]) await expect(call(actor, "select rentals.check_kpi_alerts()")).rejects.toThrow(/permission denied/);
  });

  it("an alert fires when a KPI is past its level, and not when it is at the level or has no figure", async () => {
    await level(cast.admin, "headcount", null, 1);          // headcount is 2: above 1 → fires, for this month
    await level(cast.admin, "rent_billed", 100, null);      // no rent was due last month: ₱0.00 is below ₱1.00 → fires, for last month
    await level(cast.admin, "open_blocking_tickets", null, 0); // 0 tickets is not above 0 → no alert
    await level(cast.admin, "occupancy_rate", 50, null);    // no snapshot rows last month: no figure → no alert
    await level(cast.admin, "payroll_cost_ratio", null, 1000); // nothing collected last month: no figure → no alert
    const [{ n }] = await db.sql.query<{ n: number }>("select rentals.check_kpi_alerts() as n");
    expect(n).toBe(2);
    const rows = await db.sql.query("select kpi_key, period_start::text, measured_from::text, side, level::float8 as level, value::float8 as value from rentals.kpi_alerts order by kpi_key");
    expect(rows).toEqual([
      { kpi_key: "headcount", period_start: thisMonth, measured_from: thisMonth, side: "above", level: 1, value: 2 },
      { kpi_key: "rent_billed", period_start: lastMonth, measured_from: lastMonth, side: "below", level: 100, value: 0 },
    ]);
  });

  it("once per KPI per period: a second check writes nothing, even after the level changes", async () => {
    expect((await one<{ n: number }>("select rentals.check_kpi_alerts() as n")).n).toBe(0);
    await level(cast.admin, "headcount", 5, null);
    expect((await one<{ n: number }>("select rentals.check_kpi_alerts() as n")).n).toBe(0);
    expect(await count("rentals.kpi_alerts")).toBe(2);
    await expect(db.sql.query("insert into rentals.kpi_alerts (kpi_key, period_start, measured_from, measured_to, side, level, value) values ('headcount', $1, $1, $1, 'above', 1, 3)", [thisMonth])).rejects.toThrow(/kpi_alerts_once_per_period/);
  });

  it("each admin is told once, in the app and by email; the scheduled route can run twice", async () => {
    const secondAdmin = await db.createUser("admin.two@example.test", { role: "admin" });
    expect(await checkKpiAlerts(db.sql, new Date(), { email: email.provider })).toBe(4); // 2 alerts × 2 admins
    expect(await checkKpiAlerts(db.sql, new Date(), { email: email.provider })).toBe(0);
    expect(email.sent).toHaveLength(4);
    const notes = await db.sql.query<{ user_id: string; title: string; body: string; link: string; dedupe_key: string }>(
      "select user_id, title, body, link, dedupe_key from rentals.notifications where kind = 'kpi.alert' order by dedupe_key, user_id");
    expect(notes).toHaveLength(4);
    expect(new Set(notes.map((row) => row.user_id))).toEqual(new Set([cast.admin.id, secondAdmin]));
    expect(new Set(notes.map((row) => row.dedupe_key))).toEqual(new Set([`kpi:alert:headcount:${thisMonth}`, `kpi:alert:rent_billed:${lastMonth}`]));
    expect(notes.every((row) => row.link === "/admin/kpi/alerts")).toBe(true);
    const headcount = notes.find((row) => row.dedupe_key.includes("headcount"));
    expect(headcount?.title).toBe("KPI alert: Headcount");
    expect(headcount?.body).toMatch(/is 2, above the alert level of 1\.$/);
    // Nobody but an admin was told.
    expect(await count("rentals.notifications where kind = 'kpi.alert' and user_id <> all($1::uuid[])", [[cast.admin.id, secondAdmin]])).toBe(0);
    // Through the registry too: both jobs run, and write nothing new.
    // Tuesday 2026-02-10 in Manila, so the weekly summary has nothing to do.
    const result = await runJobs({ check_kpi_alerts: JOBS.check_kpi_alerts, email_weekly_summary: JOBS.email_weekly_summary }, { now: new Date("2026-02-09T18:00:00Z"), sql: () => db.sql });
    expect(result).toMatchObject({ ok: true, ran: ["check_kpi_alerts", "email_weekly_summary"], failed: [] });
    expect(await count("rentals.notifications where kind = 'kpi.alert'")).toBe(4);
  });

  it("row policy on kpi_alerts, per role (rule 81): a person reads the alerts of the KPIs their role may see", async () => {
    const seen = async (actor: Actor) => (await call<{ kpi_key: string }>(actor, "select kpi_key from rentals.kpi_alerts order by 1")).map((row) => row.kpi_key);
    expect(await seen(cast.admin)).toEqual(["headcount", "rent_billed"]);
    expect(await seen(staffPayroll)).toEqual(["headcount", "rent_billed"]);
    expect(await seen(cast.staff)).toEqual(["rent_billed"]);
    expect(await seen(cast.hr)).toEqual(["headcount"]);
    expect(await seen(cast.payroll)).toEqual(["headcount"]);
    for (const actor of [cast.tenant, cast.employee, cast.caretaker, cast.supervisor]) expect(await seen(actor)).toEqual([]);
    await expect(call("anon", "select 1 from rentals.kpi_alerts")).rejects.toThrow(/permission denied/);
  });

  it("an alert is never changed or removed, by anyone", async () => {
    for (const actor of [...everyone, "anon" as const]) {
      await expect(call(actor, "insert into rentals.kpi_alerts (kpi_key, period_start, measured_from, measured_to, side, level, value) values ('arrears', date '2026-01-01', date '2026-01-01', date '2026-01-31', 'above', 1, 2)")).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.kpi_alerts set value = 0")).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.kpi_alerts")).rejects.toThrow(/permission denied/);
    }
    await expect(db.sql.query("update rentals.kpi_alerts set value = 0")).rejects.toThrow();
    await expect(db.sql.query("delete from rentals.kpi_alerts")).rejects.toThrow();
    expect(await count("rentals.kpi_alerts")).toBe(2);
  });
});

describe("rule 80: notes on the charts", () => {
  let noteId: string;

  it("only the admin pins a note; it is checked and written to the audit log", async () => {
    for (const actor of everyone.filter((actor) => actor !== cast.admin)) {
      await expect(call(actor, "select rentals.add_chart_annotation(date '2026-03-01', 'Rent raised (test)', null)")).rejects.toThrow(/Only the admin pins a note/);
    }
    await expect(call("anon", "select rentals.add_chart_annotation(date '2026-03-01', 'Rent raised (test)', null)")).rejects.toThrow(/permission denied/);
    await expect(call(cast.admin, "select rentals.add_chart_annotation(null, 'Rent raised (test)', null)")).rejects.toThrow(/Enter the date/);
    await expect(call(cast.admin, "select rentals.add_chart_annotation(date '2026-03-01', '  ab ', null)")).rejects.toThrow(/3 to 200 characters/);
    await expect(call(cast.admin, "select rentals.add_chart_annotation(date '2026-03-01', $1, null)", ["x".repeat(201)])).rejects.toThrow(/3 to 200 characters/);
    await expect(call(cast.admin, "select rentals.add_chart_annotation(date '2026-03-01', 'Rent raised (test)', $1)", [randomUUID()])).rejects.toThrow(/property was not found/);
    [{ id: noteId }] = await call<{ id: string }>(cast.admin, "select rentals.add_chart_annotation(date '2026-03-01', '  Rent raised (test) ', null) as id");
    await call(cast.admin, "select rentals.add_chart_annotation(date '2026-03-10', 'Roof repair (test)', $1)", [property]);
    expect(await db.sql.query("select note_date::text, note, property_id, created_by from rentals.chart_annotations order by note_date")).toEqual([
      { note_date: "2026-03-01", note: "Rent raised (test)", property_id: null, created_by: cast.admin.id },
      { note_date: "2026-03-10", note: "Roof repair (test)", property_id: property, created_by: cast.admin.id },
    ]);
    const audit = await db.sql.query<{ actor_id: string; record_id: string; after: Record<string, unknown> }>("select actor_id, record_id, after from rentals.audit_log where action = 'chart_annotation.added' order by after ->> 'note_date'");
    expect(audit).toHaveLength(2);
    expect(audit[0]).toEqual({ actor_id: cast.admin.id, record_id: noteId, after: { note_date: "2026-03-01", note: "Rent raised (test)", property_id: null } });
  });

  it("row policy on chart_annotations, per role: everyone who has a KPI page reads the notes; nobody else does", async () => {
    for (const actor of [cast.admin, cast.staff, cast.hr, cast.payroll, staffPayroll]) expect(await call(actor, "select id from rentals.chart_annotations")).toHaveLength(2);
    for (const actor of [cast.tenant, cast.employee, cast.caretaker, cast.supervisor]) expect(await call(actor, "select id from rentals.chart_annotations")).toEqual([]);
    await expect(call("anon", "select id from rentals.chart_annotations")).rejects.toThrow(/permission denied/);
  });

  it("nobody writes chart_annotations directly, the admin included", async () => {
    for (const actor of [...everyone, "anon" as const]) {
      await expect(call(actor, "insert into rentals.chart_annotations (note_date, note) values (date '2026-03-02', 'Direct (test)')")).rejects.toThrow(/permission denied/);
      await expect(call(actor, "update rentals.chart_annotations set note = 'Changed (test)'")).rejects.toThrow(/permission denied/);
      await expect(call(actor, "delete from rentals.chart_annotations")).rejects.toThrow(/permission denied/);
    }
  });

  it("only the admin removes a note, and the removal is in the audit log", async () => {
    for (const actor of everyone.filter((actor) => actor !== cast.admin)) {
      await expect(call(actor, "select rentals.remove_chart_annotation($1)", [noteId])).rejects.toThrow(/Only the admin removes a chart note/);
    }
    await expect(call("anon", "select rentals.remove_chart_annotation($1)", [noteId])).rejects.toThrow(/permission denied/);
    await call(cast.admin, "select rentals.remove_chart_annotation($1)", [noteId]);
    await expect(call(cast.admin, "select rentals.remove_chart_annotation($1)", [noteId])).rejects.toThrow(/note was not found/);
    expect(await count("rentals.chart_annotations")).toBe(1);
    expect(await db.sql.query("select actor_id, record_id, before from rentals.audit_log where action = 'chart_annotation.removed'")).toEqual([
      { actor_id: cast.admin.id, record_id: noteId, before: { note_date: "2026-03-01", note: "Rent raised (test)", property_id: null } },
    ]);
  });
});

describe("rule 81: the weekly summary", () => {
  // Monday 2026-02-09, 02:00 in Manila: the week before is Monday 2 to Sunday 8 February 2026.
  const monday = new Date("2026-02-08T18:00:00Z");
  const weekly = () => db.sql.query<{ user_id: string; title: string; body: string; link: string; email_status: string; dedupe_key: string }>(
    "select user_id, title, body, link, email_status, dedupe_key from rentals.notifications where kind = 'kpi.weekly_summary' order by created_at, user_id");

  it("is not sent on any day but Monday", async () => {
    const email = fakeEmail();
    for (const day of ["2026-02-09T18:00:00Z", "2026-02-07T18:00:00Z", "2026-02-08T15:59:00Z"]) {
      expect(await emailWeeklySummary(db.sql, new Date(day), { email: email.provider }), day).toBe(0);
    }
    expect(email.sent).toEqual([]);
    expect(await weekly()).toEqual([]);
  });

  it("is not sent while the admin has it switched off", async () => {
    await call(cast.admin, "select rentals.set_kpi_weekly_summary(false)");
    expect(await emailWeeklySummary(db.sql, monday, { email: fakeEmail().provider })).toBe(0);
    expect(await weekly()).toEqual([]);
    await call(cast.admin, "select rentals.set_kpi_weekly_summary(true)");
  });

  it("with no email provider set, it is written in the app and marked as not emailed", async () => {
    const email = fakeEmail({ configured: false });
    const admins = await count("rentals.profiles where role = 'admin'");
    expect(await emailWeeklySummary(db.sql, monday, { email: email.provider })).toBe(admins);
    expect(email.sent).toEqual([]);
    const rows = await weekly();
    expect(rows).toHaveLength(admins);
    expect(rows.every((row) => row.email_status === "not_configured" && row.link === "/admin/kpi" && row.dedupe_key === "kpi:weekly:2026-02-02")).toBe(true);
    // Only admins get it.
    expect(await count("rentals.notifications n join rentals.profiles p on p.id = n.user_id where n.kind = 'kpi.weekly_summary' and p.role <> 'admin'")).toBe(0);
  });

  it("holds last week's figures from the KPI functions: rent billed is the February rent, ₱10,000.00, due on the 5th", async () => {
    const [row] = await weekly();
    expect(row.title).toBe("Weekly summary: Feb 2, 2026 to Feb 8, 2026");
    const lines = row.body.split("\n");
    expect(lines[0]).toBe("All properties, Feb 2, 2026 to Feb 8, 2026.");
    expect(lines).toContain("Rent billed: ₱10,000.00");
    expect(lines.map((line) => line.split(/[,:]/)[0])).toEqual(["All properties", "Occupancy rate", "Vacant days", "Rent billed", "Rent collected", "Collection rate", "Arrears", "Open blocking tickets"]);
    // No payroll figure, no HR figure and nobody's name is in it.
    expect(row.body).not.toMatch(/payroll|headcount|attendance|overtime|Test (Worker|Colleague|Tenant)/i);
  });

  it("is sent once: a second run on the same Monday writes and emails nothing", async () => {
    const email = fakeEmail();
    expect(await emailWeeklySummary(db.sql, monday, { email: email.provider })).toBe(0);
    expect(email.sent).toEqual([]);
  });

  it("with a provider, the next Monday's summary is emailed to each admin once", async () => {
    const email = fakeEmail();
    const next = new Date("2026-02-15T18:00:00Z");
    const admins = await count("rentals.profiles where role = 'admin'");
    expect(await emailWeeklySummary(db.sql, next, { email: email.provider })).toBe(admins);
    expect(await emailWeeklySummary(db.sql, next, { email: email.provider })).toBe(0);
    expect(email.sent).toHaveLength(admins);
    expect(email.sent[0].subject).toContain("Weekly summary: Feb 9, 2026 to Feb 15, 2026");
  });
});
