import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { EmailMessage, EmailProvider } from "@/lib/notify/email";
import { notify } from "@/lib/notify/notify";
import { createCast, createTestDb, type Cast, type TestDb } from "../helpers/db";

let db: TestDb;
let cast: Cast;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
});
afterAll(() => db.close());

function fakeProvider(options: { configured?: boolean; fail?: boolean } = {}) {
  const sent: EmailMessage[] = [];
  const provider: EmailProvider = {
    name: "fake",
    configured: options.configured ?? true,
    notConfiguredReason: options.configured === false ? "EMAIL_API_KEY is not set." : null,
    async send(message) {
      if (options.configured === false) return { ok: false, reason: "not_configured" };
      sent.push(message);
      if (options.fail) return { ok: false, reason: "failed", detail: "provider said no" };
      return { ok: true, id: "msg_1" };
    },
  };
  return { provider, sent };
}

const rowsFor = (userId: string, kind: string) =>
  db.sql.query<{ title: string; dedupe_key: string | null; email_status: string; read_at: string | null }>(
    "select title, dedupe_key, email_status, read_at from rentals.notifications where user_id = $1 and kind = $2 order by created_at",
    [userId, kind],
  );

describe("notify()", () => {
  it("writes one in-app notification", async () => {
    const { provider } = fakeProvider({ configured: false });
    const result = await notify(db.sql, { userId: cast.tenant.id, kind: "t.basic", title: "Hello", body: "A message.", link: "/account" }, { email: provider });
    expect(result).toMatchObject({ status: "created", email: "not_configured" });
    expect(await rowsFor(cast.tenant.id, "t.basic")).toEqual([
      { title: "Hello", dedupe_key: null, email_status: "not_configured", read_at: null },
    ]);
  });

  it("de-duplicates: the same key for the same person is written and emailed once", async () => {
    const { provider, sent } = fakeProvider();
    const message = { userId: cast.tenant.id, kind: "t.dedupe", title: "Rent due", body: "Due on the 5th.", dedupeKey: "charge:1:due" };
    const first = await notify(db.sql, message, { email: provider });
    const second = await notify(db.sql, message, { email: provider });
    const third = await notify(db.sql, { ...message, title: "Rent due (again)" }, { email: provider });
    expect(first).toMatchObject({ status: "created", email: "sent" });
    expect(second).toEqual({ status: "duplicate" });
    expect(third).toEqual({ status: "duplicate" });
    expect(await rowsFor(cast.tenant.id, "t.dedupe")).toHaveLength(1);
    expect(sent).toHaveLength(1);
  });

  it("the same key for another person is a different notification", async () => {
    const { provider } = fakeProvider();
    const base = { kind: "t.dedupe2", title: "Notice", body: "Text.", dedupeKey: "same-key" };
    await notify(db.sql, { ...base, userId: cast.tenant.id }, { email: provider });
    const other = await notify(db.sql, { ...base, userId: cast.staff.id }, { email: provider });
    expect(other.status).toBe("created");
    expect(await rowsFor(cast.staff.id, "t.dedupe2")).toHaveLength(1);
  });

  it("without a key, every call is a new notification", async () => {
    const { provider } = fakeProvider();
    const message = { userId: cast.tenant.id, kind: "t.nokey", title: "Ping", body: "Text." };
    await notify(db.sql, message, { email: provider });
    await notify(db.sql, message, { email: provider });
    expect(await rowsFor(cast.tenant.id, "t.nokey")).toHaveLength(2);
  });

  it("with email set up, sends to the person's address and records that it was sent", async () => {
    const { provider, sent } = fakeProvider();
    await notify(db.sql, { userId: cast.caretaker.id, kind: "t.email", title: "Subject line", body: "Body text.", link: "/admin" }, { email: provider, siteUrl: "https://rentals.example" });
    expect(sent).toEqual([
      { to: "caretaker@example.test", subject: "Subject line", text: "Body text.\n\nhttps://rentals.example/admin" },
    ]);
    expect((await rowsFor(cast.caretaker.id, "t.email"))[0].email_status).toBe("sent");
  });

  it("with no email provider, says so and never pretends an email went out", async () => {
    const { provider, sent } = fakeProvider({ configured: false });
    const result = await notify(db.sql, { userId: cast.caretaker.id, kind: "t.noemail", title: "T", body: "B" }, { email: provider });
    expect(result).toMatchObject({ status: "created", email: "not_configured" });
    expect(sent).toEqual([]);
    expect((await rowsFor(cast.caretaker.id, "t.noemail"))[0].email_status).toBe("not_configured");
  });

  it("when the provider fails, the in-app notification stays and the failure is recorded", async () => {
    const { provider } = fakeProvider({ fail: true });
    const result = await notify(db.sql, { userId: cast.caretaker.id, kind: "t.fail", title: "T", body: "B" }, { email: provider });
    expect(result).toMatchObject({ status: "created", email: "failed" });
    expect((await rowsFor(cast.caretaker.id, "t.fail"))[0].email_status).toBe("failed");
  });

  it("when the provider throws, notify does not", async () => {
    const provider: EmailProvider = {
      name: "broken",
      configured: true,
      notConfiguredReason: null,
      send: async () => {
        throw new Error("network down");
      },
    };
    const result = await notify(db.sql, { userId: cast.caretaker.id, kind: "t.throw", title: "T", body: "B" }, { email: provider });
    expect(result).toMatchObject({ status: "created", email: "failed" });
  });

  it("in-app only when email is not asked for", async () => {
    const { provider, sent } = fakeProvider();
    const result = await notify(db.sql, { userId: cast.tenant.id, kind: "t.inapp", title: "T", body: "B", email: false }, { email: provider });
    expect(result).toMatchObject({ status: "created", email: "not_requested" });
    expect(sent).toEqual([]);
  });

  it("refuses a link that leaves the site", async () => {
    const { provider } = fakeProvider({ configured: false });
    await expect(
      notify(db.sql, { userId: cast.tenant.id, kind: "t.link", title: "T", body: "B", link: "https://evil.example" }, { email: provider }),
    ).rejects.toThrow(/link/i);
    await expect(
      db.sql.query("insert into rentals.notifications (user_id, kind, title, link) values ($1, 'x', 't', '//evil.example')", [cast.tenant.id]),
    ).rejects.toThrow(/notifications_link_check/);
  });
});

describe("notifications: policies", () => {
  let tenantNote: string;
  let staffNote: string;

  beforeAll(async () => {
    const { provider } = fakeProvider({ configured: false });
    const a = await notify(db.sql, { userId: cast.tenant.id, kind: "p.note", title: "For tenant", body: "B" }, { email: provider });
    const b = await notify(db.sql, { userId: cast.staff.id, kind: "p.note", title: "For staff", body: "B" }, { email: provider });
    if (a.status !== "created" || b.status !== "created") throw new Error("setup failed");
    tenantNote = a.id;
    staffNote = b.id;
  });

  for (const role of ["tenant", "employee", "caretaker", "staff"] as const) {
    it(`${role}: reads only their own notifications`, async () => {
      const rows = await db.as(cast[role], (run) => run<{ user_id: string }>("select user_id from rentals.notifications"));
      expect(rows.every((row) => row.user_id === cast[role].id)).toBe(true);
    });

    it(`${role}: cannot add, delete, or rewrite a notification`, async () => {
      await expect(
        db.as(cast[role], (run) => run("insert into rentals.notifications (user_id, kind, title) values ($1, 'x', 'forged')", [cast[role].id])),
      ).rejects.toThrow(/permission denied/);
      await expect(db.as(cast[role], (run) => run("delete from rentals.notifications"))).rejects.toThrow(/permission denied/);
      await expect(
        db.as(cast[role], (run) => run("update rentals.notifications set title = 'changed'")),
      ).rejects.toThrow(/permission denied/);
    });
  }

  it("a person can mark their own notification read, and nobody else's", async () => {
    const own = await db.as(cast.tenant, (run) => run("update rentals.notifications set read_at = now() where id = $1 returning id", [tenantNote]));
    expect(own).toHaveLength(1);
    const other = await db.as(cast.tenant, (run) => run("update rentals.notifications set read_at = now() where id = $1 returning id", [staffNote]));
    expect(other).toEqual([]);
    const [row] = await db.sql.query<{ read_at: string | null }>("select read_at from rentals.notifications where id = $1", [staffNote]);
    expect(row.read_at).toBeNull();
  });

  it("admin can read every notification but cannot mark another person's read", async () => {
    const rows = await db.as(cast.admin, (run) => run<{ id: string }>("select id from rentals.notifications where kind = 'p.note'"));
    expect(rows.map((row) => row.id).sort()).toEqual([tenantNote, staffNote].sort());
    const other = await db.as(cast.admin, (run) => run("update rentals.notifications set read_at = now() where id = $1 returning id", [staffNote]));
    expect(other).toEqual([]);
  });

  it("a visitor can do nothing", async () => {
    await expect(db.as("anon", (run) => run("select id from rentals.notifications"))).rejects.toThrow(/permission denied/);
  });

  it("the privileged app role can write and read", async () => {
    const rows = await db.as("app_rentals", (run) =>
      run("insert into rentals.notifications (user_id, kind, title) values ($1, 'p.app', 'By the system') returning id", [cast.tenant.id]),
    );
    expect(rows).toHaveLength(1);
  });
});
