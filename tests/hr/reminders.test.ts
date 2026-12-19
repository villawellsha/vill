import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sendHrReminders } from "@/lib/hr/jobs";
import { createCast, createTestDb, type TestDb } from "../helpers/db";
import { fakeEmail } from "../helpers/people";
import { createHrCast, hrKit, manilaDay, type HrCast } from "../helpers/hr";

/**
 * Scheduled job 8 (SPEC §8.3): HR reminders. Every name and reason here is
 * made up for the test.
 */

let db: TestDb;
let cast: HrCast;
let kit: ReturnType<typeof hrKit>;
let correction: string;
let overtime: string;
const REASON = "A reason that must stay out of every reminder";
const now = new Date();

beforeAll(async () => {
  db = await createTestDb();
  cast = await createHrCast(db, await createCast(db));
  kit = hrKit(db, cast);
  await kit.team();
  [{ id: correction }] = await kit.call<{ id: string }>(cast.employee, "select rentals.request_correction($1, '08:00', '17:00', $2) as id", [manilaDay(-2), REASON]);
  [{ id: overtime }] = await kit.call<{ id: string }>(cast.employee, "select rentals.request_overtime($1, 45, $2) as id", [manilaDay(-2), REASON]);
});
afterAll(() => db.close());

const sent = () =>
  db.sql.query<{ user_id: string; title: string; body: string; link: string; dedupe_key: string }>(
    "select user_id, title, body, link, dedupe_key from rentals.notifications where kind = 'hr.pending' order by dedupe_key, user_id",
  );

describe("HR reminders (job 8)", () => {
  it("reminds about a waiting leave request too, by the same rules", async () => {
    const leaveDb = await createTestDb();
    try {
      const leaveCast = await createHrCast(leaveDb, await createCast(leaveDb));
      const leaveKit = hrKit(leaveDb, leaveCast);
      const { worker } = await leaveKit.team();
      const [{ id: shift }] = await leaveKit.call<{ id: string }>(leaveCast.hr, "select rentals.save_shift(null, 'Day', '08:00', '17:00', 60) as id");
      await leaveKit.call(leaveCast.hr, "select rentals.set_schedule($1, $2, $2, $3)", [worker, manilaDay(-2), shift]);
      const [{ id: type }] = await leaveKit.call<{ id: string }>(leaveCast.hr, "select rentals.save_leave_type(null, 'Unpaid (test)', 0, false, false) as id");
      const [{ id }] = await leaveKit.call<{ id: string }>(leaveCast.employee, "select rentals.request_leave($1, $2, $2, $3) as id", [type, manilaDay(-2), REASON]);
      expect(await sendHrReminders(leaveDb.sql, now, { email: fakeEmail({ configured: false }).provider })).toBe(3);
      const rows = await leaveDb.sql.query<{ user_id: string; title: string; body: string; link: string; dedupe_key: string }>("select user_id, title, body, link, dedupe_key from rentals.notifications where kind = 'hr.pending'");
      expect(rows.map((row) => row.user_id).sort()).toEqual([leaveCast.supervisor.id, leaveCast.hr.id, leaveCast.admin.id].sort());
      for (const row of rows) {
        expect(row.dedupe_key).toBe(`hr:leave:${id}:pending`);
        expect(row.link).toBe("/admin/hr/leave");
        expect(`${row.title} ${row.body}`).not.toContain(REASON);
        expect(`${row.title} ${row.body}`).not.toMatch(/\d/);
      }
      expect(await sendHrReminders(leaveDb.sql, now, { email: fakeEmail({ configured: false }).provider })).toBe(0);
    } finally {
      await leaveDb.close();
    }
  });

  it("tells each person who can decide, once per request, and never the employee who asked", async () => {
    const written = await sendHrReminders(db.sql, now, { email: fakeEmail({ configured: false }).provider });
    const rows = await sent();
    // The worker's supervisor, the HR officer and the admin: three people, two requests.
    expect(written).toBe(6);
    const deciders = [cast.supervisor.id, cast.hr.id, cast.admin.id].sort();
    for (const id of [correction, overtime]) {
      const told = rows.filter((row) => row.dedupe_key.includes(id)).map((row) => row.user_id).sort();
      expect(told).toEqual(deciders);
    }
    const recipients = new Set(rows.map((row) => row.user_id));
    for (const outsider of [cast.employee, cast.colleague, cast.payroll, cast.staff, cast.caretaker, cast.tenant]) expect(recipients.has(outsider.id)).toBe(false);
  });

  it("says only that something is waiting: no name, date, time or reason", async () => {
    for (const row of await sent()) {
      const text = `${row.title} ${row.body} ${row.link}`;
      expect(text).not.toContain(REASON);
      expect(text).not.toContain("Test Worker");
      expect(text).not.toMatch(/\d/);
      expect(row.link).toBe("/admin/hr/requests");
    }
  });

  it("writes nothing new when it runs again, and nothing for a request already decided", async () => {
    expect(await sendHrReminders(db.sql, now, { email: fakeEmail({ configured: false }).provider })).toBe(0);
    await kit.call(cast.hr, "select rentals.decide_overtime($1, false, 'Not agreed beforehand')", [overtime]);
    const [{ id: later }] = await kit.call<{ id: string }>(cast.colleague, "select rentals.request_overtime($1, 30, $2) as id", [manilaDay(-1), REASON]);
    // The colleague reports to nobody: only HR and the admin can decide.
    expect(await sendHrReminders(db.sql, now, { email: fakeEmail({ configured: false }).provider })).toBe(2);
    const told = (await sent()).filter((row) => row.dedupe_key.includes(later)).map((row) => row.user_id).sort();
    expect(told).toEqual([cast.hr.id, cast.admin.id].sort());
  });

  it("tells HR, payroll and the admin once when a pay period has ended and is still open", async () => {
    const deps = { email: fakeEmail({ configured: false }).provider };
    await sendHrReminders(db.sql, now, deps); // settle the requests of the tests above
    const [{ id: ended }] = await kit.call<{ id: string }>(cast.payroll, "select rentals.save_pay_period($1, $2) as id", [manilaDay(-45), manilaDay(-31)]);
    await kit.call(cast.payroll, "select rentals.save_pay_period($1, $2)", [manilaDay(-3), manilaDay(10)]); // not over: no reminder
    const [{ id: reviewed }] = await kit.call<{ id: string }>(cast.payroll, "select rentals.save_pay_period($1, $2) as id", [manilaDay(-30), manilaDay(-16)]);
    await kit.call(cast.hr, "select rentals.set_pay_period_status($1, 'review')", [reviewed]); // already in review: no reminder
    expect(await sendHrReminders(db.sql, now, deps)).toBe(3);
    const rows = await db.sql.query<{ user_id: string; title: string; body: string; link: string; dedupe_key: string }>("select user_id, title, body, link, dedupe_key from rentals.notifications where kind = 'hr.period_ready'");
    expect(rows.map((row) => row.user_id).sort()).toEqual([cast.hr.id, cast.payroll.id, cast.admin.id].sort());
    for (const row of rows) {
      expect(row.dedupe_key).toBe(`hr:period:${ended}:ready`);
      expect(row.link).toBe("/admin/hr/periods");
      expect(`${row.title} ${row.body}`).not.toMatch(/\d/);
    }
    expect(await sendHrReminders(db.sql, now, deps)).toBe(0);
  });

  it("does not remind a supervisor about their own request", async () => {
    const [{ id }] = await kit.call<{ id: string }>(cast.supervisor, "select rentals.request_overtime($1, 30, $2) as id", [manilaDay(-1), REASON]);
    await sendHrReminders(db.sql, now, { email: fakeEmail({ configured: false }).provider });
    const told = (await sent()).filter((row) => row.dedupe_key.includes(id)).map((row) => row.user_id);
    expect(told).not.toContain(cast.supervisor.id);
  });
});
