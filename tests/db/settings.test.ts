import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SETTING_DEFAULTS, SETTING_KEYS, SETTINGS, loadSettings, parseSettingInput, resolveSettings } from "@/lib/settings";
import { createCast, createTestDb, type Cast, type TestDb } from "../helpers/db";

let db: TestDb;
let cast: Cast;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createCast(db);
});
afterAll(() => db.close());

describe("settings defaults (SPEC §12.1)", () => {
  it("the code defaults are the ones the spec names", () => {
    expect(SETTING_DEFAULTS).toMatchObject({
      order_expiry_minutes: 30, // unpaid checkout lifetime
      hold_days: 3, // hold after the fee is paid
      grace_days: 5,
      late_fee_kind: "percent",
      late_fee_percent: 2, // of the rent charge
      staff_refund_limit_centavos: 500_000, // ₱5,000
    });
  });

  it("the database is seeded with exactly the code defaults, one row per key", async () => {
    const rows = await db.sql.query<{ key: string; value: unknown }>("select key, value from rentals.settings order by key");
    expect(rows.map((row) => row.key)).toEqual([...SETTING_KEYS].sort());
    expect(Object.fromEntries(rows.map((row) => [row.key, row.value]))).toEqual(SETTING_DEFAULTS);
  });

  it("only business details are public", async () => {
    const rows = await db.sql.query<{ key: string; is_public: boolean }>("select key, is_public from rentals.settings");
    for (const row of rows) {
      expect(row.is_public, row.key).toBe(SETTINGS[row.key as keyof typeof SETTINGS].isPublic);
      expect(row.is_public, row.key).toBe(row.key.startsWith("business_"));
    }
  });

  it("loadSettings returns typed values", async () => {
    const settings = await loadSettings(db.sql);
    expect(settings).toEqual(SETTING_DEFAULTS);
  });

  it("a missing or unreadable row falls back to its default; unknown keys are ignored", () => {
    const settings = resolveSettings([
      { key: "hold_days", value: 7 },
      { key: "grace_days", value: "soon" },
      { key: "late_fee_percent", value: -1 },
      { key: "not_a_setting", value: 1 },
    ]);
    expect(settings.hold_days).toBe(7);
    expect(settings.grace_days).toBe(5);
    expect(settings.late_fee_percent).toBe(2);
    expect(settings.order_expiry_minutes).toBe(30);
    expect(settings).not.toHaveProperty("not_a_setting");
  });

  it("form input is parsed per type: whole numbers, percent, pesos to centavos, choices, text", () => {
    expect(parseSettingInput("hold_days", "4")).toEqual({ ok: true, value: 4 });
    expect(parseSettingInput("hold_days", "2.5").ok).toBe(false);
    expect(parseSettingInput("hold_days", "0").ok).toBe(false);
    expect(parseSettingInput("grace_days", "0")).toEqual({ ok: true, value: 0 });
    expect(parseSettingInput("late_fee_percent", "2.5")).toEqual({ ok: true, value: 2.5 });
    expect(parseSettingInput("late_fee_percent", "101").ok).toBe(false);
    expect(parseSettingInput("staff_refund_limit_centavos", "5,000.50")).toEqual({ ok: true, value: 500_050 });
    expect(parseSettingInput("staff_refund_limit_centavos", "19.99")).toEqual({ ok: true, value: 1_999 });
    expect(parseSettingInput("staff_refund_limit_centavos", "1.005").ok).toBe(false);
    expect(parseSettingInput("staff_refund_limit_centavos", "-1").ok).toBe(false);
    expect(parseSettingInput("late_fee_kind", "fixed")).toEqual({ ok: true, value: "fixed" });
    expect(parseSettingInput("late_fee_kind", "double").ok).toBe(false);
    expect(parseSettingInput("business_name", "  Triple R  ")).toEqual({ ok: true, value: "Triple R" });
  });
});

describe("settings: policies", () => {
  it("a visitor reads only the public rows", async () => {
    const rows = await db.as("anon", (run) => run<{ key: string }>("select key from rentals.settings"));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.key.startsWith("business_"))).toBe(true);
  });

  for (const role of ["tenant", "employee", "caretaker"] as const) {
    it(`${role}: reads only the public rows`, async () => {
      const rows = await db.as(cast[role], (run) => run<{ key: string }>("select key from rentals.settings"));
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((row) => row.key.startsWith("business_"))).toBe(true);
    });
  }

  for (const role of ["staff", "admin"] as const) {
    it(`${role}: reads every setting`, async () => {
      const rows = await db.as(cast[role], (run) => run("select key from rentals.settings"));
      expect(rows).toHaveLength(SETTING_KEYS.length);
    });
  }

  for (const role of ["tenant", "employee", "caretaker", "staff", "admin"] as const) {
    it(`${role}: cannot write the table directly`, async () => {
      await expect(
        db.as(cast[role], (run) => run("update rentals.settings set value = '99' where key = 'hold_days'")),
      ).rejects.toThrow(/permission denied/);
      await expect(
        db.as(cast[role], (run) => run("insert into rentals.settings (key, value) values ('x', '1')")),
      ).rejects.toThrow(/permission denied/);
      await expect(db.as(cast[role], (run) => run("delete from rentals.settings"))).rejects.toThrow(/permission denied/);
    });
  }

  for (const role of ["tenant", "employee", "caretaker", "staff"] as const) {
    it(`${role}: cannot change a setting through the function`, async () => {
      await expect(
        db.as(cast[role], (run) => run("select rentals.set_settings('{\"hold_days\": 9}'::jsonb)")),
      ).rejects.toThrow(/Only an admin/);
    });
  }

  it("a visitor cannot call the function", async () => {
    await expect(
      db.as("anon", (run) => run("select rentals.set_settings('{\"hold_days\": 9}'::jsonb)")),
    ).rejects.toThrow(/permission denied/);
  });

  it("the privileged app role reads every setting", async () => {
    const rows = await db.as("app_rentals", (run) => run("select key from rentals.settings"));
    expect(rows).toHaveLength(SETTING_KEYS.length);
  });
});

describe("set_settings", () => {
  it("an admin changes several settings at once; each change is in the audit log with before and after", async () => {
    const [{ changed }] = await db.as(cast.admin, (run) =>
      run<{ changed: number }>("select rentals.set_settings($1::jsonb) as changed", [
        JSON.stringify({ hold_days: 5, business_name: "Triple R Rentals", grace_days: 5 }),
      ]),
    );
    expect(changed).toBe(2); // grace_days was already 5

    const settings = await loadSettings(db.sql);
    expect(settings.hold_days).toBe(5);
    expect(settings.business_name).toBe("Triple R Rentals");

    const audit = await db.sql.query(
      "select actor_id, action, table_name, record_id, before, after from rentals.audit_log where action = 'settings.changed' order by record_id",
    );
    expect(audit).toEqual([
      { actor_id: cast.admin.id, action: "settings.changed", table_name: "settings", record_id: "business_name", before: { value: "" }, after: { value: "Triple R Rentals" } },
      { actor_id: cast.admin.id, action: "settings.changed", table_name: "settings", record_id: "hold_days", before: { value: 3 }, after: { value: 5 } },
    ]);
  });

  it("refuses an unknown key, a value of the wrong type and a negative number, and then changes nothing", async () => {
    const attempt = (values: unknown) =>
      db.as(cast.admin, (run) => run("select rentals.set_settings($1::jsonb)", [JSON.stringify(values)]));
    await expect(attempt({ order_expiry_minutes: 45, made_up: 1 })).rejects.toThrow(/Unknown setting/);
    await expect(attempt({ order_expiry_minutes: "45" })).rejects.toThrow(/wrong type/);
    await expect(attempt({ order_expiry_minutes: -5 })).rejects.toThrow(/negative/);
    await expect(attempt([1, 2])).rejects.toThrow(/object/);
    expect((await loadSettings(db.sql)).order_expiry_minutes).toBe(30);
  });
});
