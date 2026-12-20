import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createCast, createTestDb, type Actor, type TestDb } from "../helpers/db";
import { createHrCast, type HrCast } from "../helpers/hr";
import { makeListedBed, makeProperty } from "../helpers/inventory";
import { backdated } from "../helpers/kpi";

/**
 * Build step 24 (SPEC §7 and §10, "Policies"): every table, every role.
 *
 * Each module's own test file proves, with rows, what each role reads and
 * writes in its tables. This file is the net under them. It walks every table
 * the migrations create and, for a visitor and for each of the eight kinds
 * of login, runs the direct writes for real. A table that a later migration
 * adds fails here until it is listed, with the file that proves its rows.
 *
 * Every name here is made up for the test.
 */

type Command = "insert" | "update" | "delete";

/** The only tables a signed-in person may write without going through a rule function, and how. */
const DIRECT_WRITES: Record<string, Command[]> = {
  assets: ["insert", "update", "delete"],
  beds: ["insert", "update", "delete"],
  units: ["insert", "update", "delete"],
  unit_media: ["insert", "update", "delete"],
  owners: ["insert", "update", "delete"],
  properties: ["insert", "update"],
  property_staff: ["insert", "delete"],
  viewing_slots: ["insert", "update", "delete"],
  viewings: ["insert", "update"],
  inquiries: ["insert", "update"],
  favorites: ["insert", "delete"],
  notifications: ["update"],
  profiles: ["update"],
};

/** What a visitor who is not signed in may read: listed inventory (rule 4, some columns), the policy in force, public settings. */
const VISITOR_READS = ["beds", "cancellation_policies", "properties", "settings", "unit_media", "units"];

/** Where the per-role proof of each table's rows is. */
const PROVED_IN: Record<string, string> = {
  applications: "bookings", reservations: "bookings", booking_events: "bookings",
  asset_condition_log: "assets-keys-meters", assets: "assets-keys-meters", key_log: "assets-keys-meters", meter_readings: "assets-keys-meters",
  attendance: "hr-attendance", attendance_corrections: "hr-attendance", overtime_requests: "hr-attendance", schedules: "hr-attendance", shifts: "hr-attendance", holidays: "hr-attendance", hr_settings: "hr-attendance",
  audit_log: "audit-log",
  beds: "inventory", units: "inventory", unit_media: "inventory", owners: "inventory",
  cancellation_policies: "online-booking",
  charges: "leasing", leases: "leasing", tenants: "leasing", lease_requests: "leasing",
  chart_annotations: "kpi-dashboards", kpi_alerts: "kpi-dashboards", kpi_settings: "kpi-dashboards",
  kpi_definitions: "kpi-core", kpi_targets: "kpi-core", occupancy_daily: "kpi-core",
  compensation: "hr-records", employee_documents: "hr-records", employee_private: "hr-records", employees: "hr-records",
  deposit_transactions: "checklists-deposits", inspection_items: "checklists-deposits", inspections: "checklists-deposits",
  expenses: "expenses-reports",
  favorites: "public-site",
  inquiries: "leads", viewing_slots: "leads", viewings: "leads",
  leave_balances: "hr-leave", leave_ledger: "hr-leave", leave_requests: "hr-leave", leave_types: "hr-leave",
  ledger_entries: "billing", payment_allocations: "billing", payments: "billing", receipts: "billing",
  maintenance_tickets: "maintenance",
  notifications: "notifications",
  order_items: "orders", orders: "orders", refunds: "orders", webhook_events: "orders",
  pay_periods: "hr-pay-periods", payroll_adjustments: "hr-pay-periods", payroll_inputs: "hr-pay-periods",
  profiles: "profiles",
  properties: "property-staff", property_staff: "property-staff",
  settings: "settings",
  sign_in_attempts: "sign-in-limit",
  status_log: "status",
};

let db: TestDb;
let cast: HrCast;
let people: [string, Actor][];
let tables: string[];
let world: { property: string; unit: string; bed: string; owner: string; inquiry: string; slot: string; someone: string; secondCaretaker: string; freeInquiry: string; freeSlot: string };

const attempt = async (actor: Actor, text: string, params: unknown[] = []): Promise<string> => {
  try {
    // Whatever happens is undone, so one role's attempt cannot change what the next one meets.
    await db.as(actor, async (run) => {
      const rows = await run(text, params);
      throw new Error(`ROWS:${rows.length}`);
    });
    return "unreachable";
  } catch (error) {
    return (error as Error).message;
  }
};

beforeAll(async () => {
  db = await createTestDb();
  cast = await createHrCast(db, await createCast(db));
  people = [["visitor", "anon"], ...Object.entries(cast).map(([name, actor]) => [name, actor] as [string, Actor])];
  tables = (await db.sql.query<{ t: string }>("select c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'rentals' and c.relkind = 'r' order by 1")).map((row) => row.t);

  // One row in each table that can be written directly, none of it belonging to a login of the cast.
  const someone = await db.createUser("someone.else@example.test");
  const secondCaretaker = await db.createUser("second.caretaker@example.test", { role: "caretaker" });
  const property = await makeProperty(db, "Test Property A");
  const { unitId: unit, bedId: bed } = await makeListedBed(db, property);
  const one = async (text: string, params: unknown[] = []) => (await db.sql.query<{ id: string }>(text, params))[0].id;
  const made = await backdated(db, async () => {
    const owner = await one("insert into rentals.owners (name) values ('Test Owner') returning id");
    await one("insert into rentals.assets (name, unit_id) values ('Test asset', $1) returning id", [unit]);
    // The caretaker of the cast is assigned to the property: even so, a caretaker writes none of these tables.
    await one("insert into rentals.property_staff (property_id, profile_id) values ($1, $2) returning id", [property, cast.caretaker.id]);
    const inquiry = await one("insert into rentals.inquiries (name, email, unit_id) values ('Test Visitor', 'visitor@example.test', $1) returning id", [unit]);
    const slot = await one("insert into rentals.viewing_slots (property_id, starts_at, ends_at) values ($1, now() + interval '2 days', now() + interval '2 days 1 hour') returning id", [property]);
    await one("insert into rentals.viewings (inquiry_id, slot_id) values ($1, $2) returning id", [inquiry, slot]);
    await one("insert into rentals.favorites (profile_id, unit_id) values ($1, $2) returning id", [someone, unit]);
    await one("insert into rentals.notifications (user_id, kind, title) values ($1, 'test', 'Test message') returning id", [someone]);
    // An inquiry and a time with no viewing yet, for the insert that must be refused.
    const freeInquiry = await one("insert into rentals.inquiries (name, email, unit_id) values ('Test Visitor Two', 'visitor.two@example.test', $1) returning id", [unit]);
    const freeSlot = await one("insert into rentals.viewing_slots (property_id, starts_at, ends_at) values ($1, now() + interval '4 days', now() + interval '4 days 1 hour') returning id", [property]);
    return { owner, inquiry, slot, freeInquiry, freeSlot };
  });
  world = { property, unit, bed, someone, secondCaretaker, ...made };
});
afterAll(() => db.close());

describe("every table is accounted for", () => {
  it("each table of the schema names the test file that proves its rows per role, and that file reads the table", () => {
    expect(Object.keys(PROVED_IN).sort()).toEqual(tables);
    for (const [table, file] of Object.entries(PROVED_IN)) {
      const text = readFileSync(new URL(`./${file}.test.ts`, import.meta.url), "utf8");
      expect(text, `${file}.test.ts should test ${table}`).toMatch(new RegExp(`\\b${table}\\b`));
      expect(text, `${file}.test.ts should test roles`).toMatch(/cast\.(tenant|staff|admin)|"anon"/);
    }
  });

  it("row level security is on for every table, and each table a person can read has a policy that is not simply 'everyone'", async () => {
    const rows = await db.sql.query<{ t: string; rls: boolean; policies: number; open: number }>(
      `select c.relname as t, c.relrowsecurity as rls,
              (select count(*)::int from pg_policies p where p.schemaname = 'rentals' and p.tablename = c.relname) as policies,
              (select count(*)::int from pg_policies p where p.schemaname = 'rentals' and p.tablename = c.relname and (p.qual = 'true' or p.with_check = 'true')) as open
       from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'rentals' and c.relkind = 'r'`);
    for (const row of rows) {
      expect(row.rls, row.t).toBe(true);
      expect(row.open, `${row.t} has a policy that lets everyone through`).toBe(0);
      const readable = (await db.sql.query<{ yes: boolean }>("select has_table_privilege('authenticated', format('rentals.%I', $1::text), 'SELECT') or has_any_column_privilege('authenticated', format('rentals.%I', $1::text), 'SELECT') as yes", [row.t]))[0].yes;
      if (readable) expect(row.policies, `${row.t} can be read but has no policy`).toBeGreaterThan(0);
    }
  });

  it("the grants are exactly the ones listed above: direct writes on 13 tables, nothing for a visitor but six reads", async () => {
    const rows = await db.sql.query<{ t: string; role: string; command: string }>(
      `select c.relname as t, r.role, lower(p.command) as command
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
       cross join (values ('anon'), ('authenticated')) r(role)
       cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE')) p(command)
       where n.nspname = 'rentals' and c.relkind = 'r'
         and (has_table_privilege(r.role, c.oid, p.command) or (p.command <> 'DELETE' and has_any_column_privilege(r.role, c.oid, p.command)))`);
    const of = (role: string, test: (command: string) => boolean) => {
      const found: Record<string, string[]> = {};
      for (const row of rows.filter((item) => item.role === role && test(item.command))) (found[row.t] ??= []).push(row.command);
      for (const list of Object.values(found)) list.sort();
      return found;
    };
    expect(of("authenticated", (command) => command !== "select")).toEqual(Object.fromEntries(Object.entries(DIRECT_WRITES).map(([table, commands]) => [table, [...commands].sort()])));
    expect(of("anon", (command) => command !== "select")).toEqual({});
    expect(Object.keys(of("anon", (command) => command === "select")).sort()).toEqual(VISITOR_READS);
    expect(tables.filter((table) => !Object.keys(of("authenticated", (command) => command === "select")).includes(table)).sort()).toEqual(["employee_private", "sign_in_attempts"]);
    // maintenance_tickets is read column by column: the cost columns are not granted (0022).
    expect(rows.some((row) => row.t === "maintenance_tickets" && row.role === "authenticated" && row.command === "select")).toBe(true);
    expect((await db.sql.query<{ whole: boolean }>("select has_table_privilege('authenticated', 'rentals.maintenance_tickets', 'SELECT') as whole"))[0].whole).toBe(false);
  });

  it("the only functions a visitor can run are the public site's", async () => {
    const rows = await db.sql.query<{ f: string }>("select distinct p.proname as f from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'rentals' and has_function_privilege('anon', p.oid, 'EXECUTE') order by 1");
    expect(rows.map((row) => row.f)).toEqual([
      // Role helpers the policies call; each answers "no" for a visitor.
      "auth_hr_role", "auth_role",
      "bed_is_listed", "book_viewing", "expire_stale",
      "has_hr_role", "is_admin", "is_assigned_to", "is_listed", "is_staff",
      "manila_today", "move_in_cost", "move_in_cost_breakdown", "open_viewing_slots",
      "property_is_listed", "search_listings", "submit_inquiry",
      "unit_has_listed_bed", "unit_is_listed", "unit_is_published",
    ]);
  });
});

describe("direct writes, table by table and role by role", () => {
  it("a table with no write grant refuses insert, update and delete from a visitor and from every role, the admin included", async () => {
    const closed = tables.filter((table) => !(table in DIRECT_WRITES));
    expect(closed).toHaveLength(tables.length - 13);
    for (const table of tables) {
      const open = DIRECT_WRITES[table] ?? [];
      for (const [name, actor] of people) {
        if (!open.includes("insert")) expect(await attempt(actor, `insert into rentals.${table} default values`), `${name} insert ${table}`).toMatch(/permission denied/);
        if (!open.includes("update")) expect(await attempt(actor, `update rentals.${table} set id = id`), `${name} update ${table}`).toMatch(/permission denied/);
        if (!open.includes("delete")) expect(await attempt(actor, `delete from rentals.${table}`), `${name} delete ${table}`).toMatch(/permission denied/);
      }
    }
  });

  it("a visitor reads no table but the six of the public site", async () => {
    for (const table of tables) {
      const result = await attempt("anon", `select id from rentals.${table} limit 1`);
      if (VISITOR_READS.includes(table)) expect(result, table).toMatch(/^ROWS:/);
      else expect(result, table).toMatch(/permission denied/);
    }
  });

  it("where a table can be written directly, only office staff can: a tenant, an employee, a caretaker (even of that property), hr, payroll and a supervisor add nothing", async () => {
    const inserts: Record<string, [string, unknown[]]> = {
      assets: ["insert into rentals.assets (name, unit_id) values ('x', $1) returning id", [world.unit]],
      beds: ["insert into rentals.beds (unit_id, code, label) values ($1, 'ZZ', 'x') returning id", [world.unit]],
      units: ["insert into rentals.units (property_id, code, name, type) values ($1, 'ZZ', 'x', 'apartment') returning id", [world.property]],
      unit_media: ["insert into rentals.unit_media (unit_id, path) values ($1, 'x/photos/x.jpg') returning id", [world.unit]],
      owners: ["insert into rentals.owners (name) values ('x') returning id", []],
      properties: ["insert into rentals.properties (name) values ('x') returning id", []],
      property_staff: ["insert into rentals.property_staff (property_id, profile_id) values ($1, $2) returning id", [world.property, world.secondCaretaker]],
      viewing_slots: ["insert into rentals.viewing_slots (property_id, starts_at, ends_at) values ($1, now() + interval '3 days', now() + interval '3 days 1 hour') returning id", [world.property]],
      viewings: ["insert into rentals.viewings (inquiry_id, slot_id) values ($1, $2) returning id", [world.freeInquiry, world.freeSlot]],
      inquiries: ["insert into rentals.inquiries (name, email) values ('x', 'x@example.test') returning id", []],
    };
    expect(Object.keys(inserts).sort()).toEqual(Object.keys(DIRECT_WRITES).filter((table) => DIRECT_WRITES[table].includes("insert") && table !== "favorites").sort());
    for (const [table, [text, params]] of Object.entries(inserts)) {
      for (const name of ["tenant", "employee", "caretaker", "hr", "payroll", "supervisor", "colleague"] as const) {
        expect(await attempt(cast[name], text, params), `${name} insert ${table}`).toMatch(/row-level security/);
      }
      expect(await attempt("anon", text, params), `visitor insert ${table}`).toMatch(/permission denied/);
    }
  });

  it("…and change or remove nothing: their update and delete reach no row", async () => {
    const column: Record<string, string> = { assets: "name", beds: "label", units: "name", unit_media: "caption", owners: "name", properties: "name", viewing_slots: "capacity", viewings: "note", inquiries: "notes" };
    for (const [table, commands] of Object.entries(DIRECT_WRITES)) {
      if (["favorites", "notifications", "profiles"].includes(table)) continue;
      expect(await db.sql.query(`select 1 from rentals.${table} limit 1`), `${table} has a row to try`).toHaveLength(1);
      for (const name of ["tenant", "employee", "caretaker", "hr", "payroll", "supervisor", "colleague"] as const) {
        if (commands.includes("update")) expect(await attempt(cast[name], `update rentals.${table} set ${column[table]} = ${column[table]} returning id`), `${name} update ${table}`).toBe("ROWS:0");
        if (commands.includes("delete")) expect(await attempt(cast[name], `delete from rentals.${table} returning id`), `${name} delete ${table}`).toBe("ROWS:0");
      }
    }
  });

  it("favorites, notifications and profiles are a person's own: no role, the admin included, changes another person's", async () => {
    for (const [name, actor] of people.filter(([name]) => name !== "visitor")) {
      expect(await attempt(actor, "insert into rentals.favorites (profile_id, unit_id) values ($1, $2) returning id", [world.someone, world.unit]), `${name} favorites`).toMatch(/permission denied|row-level security/);
      expect(await attempt(actor, "delete from rentals.favorites where profile_id = $1 returning id", [world.someone]), `${name} favorites`).toBe("ROWS:0");
      expect(await attempt(actor, "update rentals.notifications set read_at = now() where user_id = $1 returning id", [world.someone]), `${name} notifications`).toBe("ROWS:0");
      expect(await attempt(actor, "update rentals.profiles set full_name = 'Changed' where id = $1 returning id", [world.someone]), `${name} profiles`).toBe("ROWS:0");
      // No person changes their own role either: the column is not theirs to write.
      expect(await attempt(actor, "update rentals.profiles set role = 'admin' where id = (select auth.uid())"), `${name} role`).toMatch(/permission denied/);
      expect(await attempt(actor, "update rentals.profiles set hr_role = 'payroll' where id = (select auth.uid())"), `${name} hr_role`).toMatch(/permission denied/);
    }
    expect(await db.sql.query("select full_name from rentals.profiles where full_name = 'Changed'")).toEqual([]);
  });
});
