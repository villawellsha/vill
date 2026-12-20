import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JOBS, JOB_ORDER, runJobs } from "@/lib/cron/jobs";
import { createCast, createTestDb, type TestDb } from "../helpers/db";
import { createHrCast, hrKit, type HrCast } from "../helpers/hr";
import { makeProperty } from "../helpers/inventory";
import { leasing } from "../helpers/leasing";

/**
 * Build step 24: the acceptance list of SPEC §10, as far as it can be run
 * without a browser. The eight end-to-end stories need a live sign-in service
 * and cannot be opened in a browser here; two of them are walked below through
 * the same database functions the screens call, and the README lists where
 * the rest are proved piece by piece.
 *
 * Every name and figure is made up for the test.
 */

let db: TestDb;
let cast: HrCast;
let property: string;
let kit: ReturnType<typeof leasing>;

const one = async <T>(text: string, params: unknown[] = []) => (await db.sql.query<T>(text, params))[0];
const listed = (id: string) => db.as("anon", (run) => run<{ listing_id: string }>("select listing_id from rentals.search_listings(null, null, null, null, null) where listing_id = $1", [id]));

beforeAll(async () => {
  db = await createTestDb();
  cast = await createHrCast(db, await createCast(db));
  property = await makeProperty(db, "Test Property A");
  kit = leasing(db, cast, property);
});
afterAll(() => db.close());

describe("SPEC §10, story 1, through the rule functions", () => {
  it("a visitor finds a listing, books a viewing and applies; staff approve and activate the lease; the listing disappears", async () => {
    const unit = await kit.unitForRent();
    // The visitor, not signed in, finds it in the search and opens a viewing time.
    expect(await listed(unit)).toHaveLength(1);
    const slot = (await one<{ id: string }>("insert into rentals.viewing_slots (property_id, starts_at, ends_at) values ($1, now() + interval '2 days', now() + interval '2 days 1 hour') returning id", [property])).id;
    const open = await db.as("anon", (run) => run<{ slot_id: string }>("select slot_id from rentals.open_viewing_slots($1)", [unit]));
    expect(open.map((row) => row.slot_id)).toEqual([slot]);
    await db.as("anon", (run) => run("select rentals.book_viewing($1, $2, 'Test Visitor', '09170000001', 'story.one@example.test', '', true)", [unit, slot]));
    expect(await db.sql.query("select status from rentals.viewings where slot_id = $1", [slot])).toEqual([{ status: "booked" }]);
    expect(await db.as("anon", (run) => run("select slot_id from rentals.open_viewing_slots($1)", [unit]))).toEqual([]);

    // They sign up and apply; staff approve, which drafts the lease; staff set the terms and activate it.
    const applicant = await kit.person();
    const { leaseId } = await kit.draftLease(applicant, unit);
    await kit.setTerms(leaseId, "2027-01-16", "2027-04-15");
    expect(await listed(unit), "still on the site until the lease starts").toHaveLength(1);
    await kit.call(cast.staff, "select rentals.activate_lease($1)", [leaseId]);

    expect(await db.sql.query("select status from rentals.leases where id = $1", [leaseId])).toEqual([{ status: "active" }]);
    expect(await db.sql.query("select status from rentals.units where id = $1", [unit])).toEqual([{ status: "occupied" }]);
    expect(await listed(unit)).toEqual([]);
    expect(await db.as("anon", (run) => run("select listing_id from rentals.listings where listing_id = $1", [unit]))).toEqual([]);
    // The new tenant sees their lease and its charges; the visitor's other details stay with the office.
    expect(await db.as(applicant, (run) => run("select id from rentals.leases"))).toEqual([{ id: leaseId }]);
    expect((await db.as(applicant, (run) => run("select id from rentals.charges"))).length).toBe(6);
  });
});

describe("SPEC §10, idempotency: the scheduled route run twice changes nothing the second time", () => {
  it("with rent overdue, an employee team, an alert level and an unpaid checkout in the database, a second run of all eleven jobs adds, changes and removes no row", async () => {
    // A lease that began in the past and was never paid: late fees and reminders are due.
    await kit.activeLease(undefined, "2026-01-16", "2027-06-15");
    await hrKit(db, cast).team();
    await db.as(cast.admin, (run) => run("select rentals.set_kpi_alert_level('headcount', null, 1)"));
    await db.as(cast.admin, (run) => run("select rentals.set_kpi_alert_level('arrears', null, 100)"));

    const tables = (await db.sql.query<{ t: string }>("select c.relname as t from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'rentals' and c.relkind = 'r' order by 1")).map((row) => row.t);
    /** Every table: how many rows, and the newest change. A row added, changed or removed moves one of the two. */
    const picture = async () => {
      const all: Record<string, string> = {};
      for (const table of tables) {
        const row = await one<{ n: number; latest: string | null }>(`select count(*)::int as n, max(updated_at)::text as latest from rentals.${table}`);
        all[table] = `${row.n} rows, last change ${row.latest}`;
      }
      return all;
    };

    const now = new Date();
    const context = { now, sql: () => db.sql };
    const before = await picture();
    const first = await runJobs(JOBS, context);
    expect(first).toEqual({ ok: true, ran: [...JOB_ORDER], failed: [], pending: [] });
    const afterFirst = await picture();
    // The first run did real work: a late fee, messages, today's snapshot, an alert.
    expect(afterFirst).not.toEqual(before);
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.charges where type = 'late_fee'")).n).toBeGreaterThan(0);
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.occupancy_daily")).n).toBeGreaterThan(0);
    expect((await one<{ n: number }>("select count(*)::int as n from rentals.kpi_alerts")).n).toBe(2);

    const second = await runJobs(JOBS, context);
    expect(second).toEqual(first);
    expect(await picture()).toEqual(afterFirst);

    // And a third time, an hour later the same day.
    await runJobs(JOBS, { now: new Date(now.getTime() + 3_600_000), sql: () => db.sql });
    const afterThird = await picture();
    // A new Manila day, or a Monday crossed in that hour, may add that day's rows; nothing else may differ.
    if (new Date(now.getTime() + 8 * 3_600_000).getUTCDate() === new Date(now.getTime() + 9 * 3_600_000).getUTCDate()) expect(afterThird).toEqual(afterFirst);
  });
});
