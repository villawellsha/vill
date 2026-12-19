import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { formReader } from "@/lib/forms/read";
import { INQUIRY_STATUSES, nextInquiryStatuses } from "@/lib/leads/constants";
import { groupByManilaDay, manilaSlotTimes, parseTarget, slotClock } from "@/lib/leads/slots";
import type { EmailProvider } from "@/lib/notify/email";
import { notifyOffice } from "@/lib/notify/office";
import { createCast, createTestDb, type Cast, type TestDb } from "../helpers/db";

describe("rule 51: the stages a staff member is offered", () => {
  it("rule 51: forward stages and Lost; never Won by hand; a lost inquiry reopens as Contacted", () => {
    expect(nextInquiryStatuses("new")).toEqual(["contacted", "viewing", "applied", "lost"]);
    expect(nextInquiryStatuses("contacted")).toEqual(["viewing", "applied", "lost"]);
    expect(nextInquiryStatuses("viewing")).toEqual(["applied", "lost"]);
    expect(nextInquiryStatuses("applied")).toEqual(["lost"]);
    expect(nextInquiryStatuses("lost")).toEqual(["contacted"]);
    expect(nextInquiryStatuses("won")).toEqual([]);
    for (const status of INQUIRY_STATUSES) expect(nextInquiryStatuses(status)).not.toContain("won");
  });
});

describe("viewing times are typed and shown in Manila time", () => {
  it("a Manila date and clock times become the right instants (UTC+8, no daylight saving)", () => {
    expect(manilaSlotTimes("2027-01-09", "09:00", "10:30")).toEqual({ startsAt: "2027-01-09T01:00:00.000Z", endsAt: "2027-01-09T02:30:00.000Z" });
    // Early morning in Manila is still the day before in UTC.
    expect(manilaSlotTimes("2027-01-09", "07:15", "08:00").startsAt).toBe("2027-01-08T23:15:00.000Z");
    expect(() => manilaSlotTimes("2027-02-30", "09:00", "10:00")).toThrow();
  });

  it("shows clock times in Manila and groups slots by Manila day", () => {
    expect(slotClock("2027-01-09T01:00:00.000Z", "2027-01-09T02:30:00.000Z")).toMatch(/^9:00\sAM to 10:30\sAM$/i);
    const groups = groupByManilaDay([
      { starts_at: "2027-01-08T23:15:00.000Z" }, // 7:15 on the 9th in Manila
      { starts_at: "2027-01-09T01:00:00.000Z" },
      { starts_at: "2027-01-09T16:30:00.000Z" }, // 00:30 on the 10th in Manila
    ]);
    expect(groups.map((group) => [group.day, group.slots.length])).toEqual([
      ["2027-01-09", 2],
      ["2027-01-10", 1],
    ]);
  });

  it("reads which place a staff member chose", () => {
    const id = "00000000-0000-4000-8000-000000000001";
    expect(parseTarget("")).toEqual({ unitId: null, bedId: null });
    expect(parseTarget(`unit:${id}`)).toEqual({ unitId: id, bedId: null });
    expect(parseTarget(`bed:${id}`)).toEqual({ unitId: null, bedId: id });
    for (const bad of ["unit:1", `room:${id}`, `unit:${id}:x`, id]) expect(parseTarget(bad)).toBe("invalid");
  });
});

describe("forms keep what was typed when they fail (SPEC §6.7)", () => {
  it("collects a message per field and hands every typed value back", () => {
    const data = new FormData();
    data.set("name", "  ");
    data.set("date", "2027-02-30");
    data.set("capacity", "0");
    data.set("start", "25:00");
    data.set("note", "kept as typed");
    const form = formReader(data);
    form.text("name", { required: "Enter a name.", max: 10 });
    form.date("date", { required: "Enter the date." });
    form.integer("capacity", { min: 1, max: 50 });
    form.time("start", "Enter the start time.");
    form.text("note", { max: 100 });
    expect(form.ok).toBe(false);
    expect(form.errors).toEqual({ name: "Enter a name.", date: "Enter a date.", capacity: "Enter a number from 1 to 50.", start: "Enter the start time." });
    expect(form.failed().values).toEqual({ name: "  ", date: "2027-02-30", capacity: "0", start: "25:00", note: "kept as typed" });
  });

  it("accepts good values", () => {
    const data = new FormData();
    data.set("date", "2027-02-28");
    data.set("capacity", "3");
    data.set("start", "09:05");
    data.set("id", "00000000-0000-4000-8000-000000000001");
    data.set("consent", "on");
    const form = formReader(data);
    expect(form.date("date")).toBe("2027-02-28");
    expect(form.integer("capacity", { min: 1, max: 50 })).toBe(3);
    expect(form.time("start", "x")).toBe("09:05");
    expect(form.id("id")).toBe("00000000-0000-4000-8000-000000000001");
    expect(form.id("missing")).toBeNull();
    expect(form.checked("consent")).toBe(true);
    expect(form.ok).toBe(true);
  });
});

describe("notifyOffice", () => {
  let db: TestDb;
  let cast: Cast;
  const sent: string[] = [];
  const email: EmailProvider = {
    configured: true,
    notConfiguredReason: "",
    async send(message) {
      sent.push(message.to);
      return { ok: true };
    },
  } as EmailProvider;

  beforeAll(async () => {
    db = await createTestDb();
    cast = await createCast(db);
  });
  afterAll(() => db.close());

  it("writes one message for each staff member and admin, nobody else, and once however often it runs", async () => {
    const message = { kind: "inquiry.new", title: "New inquiry", body: "A question came in.", link: "/admin/leads", dedupeKey: "inquiry:test:new" };
    expect(await notifyOffice(db.sql, message, { email })).toBe(2);
    expect(await notifyOffice(db.sql, message, { email })).toBe(0);
    const rows = await db.sql.query<{ user_id: string }>("select user_id from rentals.notifications where dedupe_key = 'inquiry:test:new'");
    expect(rows.map((row) => row.user_id).sort()).toEqual([cast.staff.id, cast.admin.id].sort());
    expect(sent.sort()).toEqual(["admin@example.test", "staff@example.test"]);
  });
});
