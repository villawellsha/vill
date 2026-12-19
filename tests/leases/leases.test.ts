import { describe, expect, it } from "vitest";
import { JOBS, JOB_ORDER } from "@/lib/cron/jobs";
import { CHARGE_STATUS_LABELS, CHARGE_TYPE_LABELS, LEASE_REQUEST_TYPES, LEASE_STATUSES, chargesTotal } from "@/lib/leases/constants";
import { SETTINGS, SETTING_GROUPS } from "@/lib/settings";

describe("lease lists match the database (SPEC §5.3)", () => {
  it("statuses, charge types and request types", () => {
    expect(LEASE_STATUSES).toEqual(["draft", "active", "ended", "cancelled"]);
    expect(Object.keys(CHARGE_TYPE_LABELS)).toEqual(["rent", "deposit", "advance", "utility", "late_fee", "damage", "other"]);
    expect(Object.keys(CHARGE_STATUS_LABELS)).toEqual(["unpaid", "partial", "paid", "void"]);
    expect(LEASE_REQUEST_TYPES).toEqual(["extension", "early_move_out"]);
  });
});

describe("the total of a charge schedule", () => {
  it("adds whole centavos and leaves void charges out", () => {
    expect(
      chargesTotal([
        { amount_centavos: 516_129, status: "unpaid" },
        { amount_centavos: 1_000_000, status: "paid" },
        { amount_centavos: 1_000_000, status: "void" },
        { amount_centavos: 500_000, status: "partial" },
      ]),
    ).toBe(2_016_129);
    expect(chargesTotal([])).toBe(0);
  });
});

describe("leasing settings (rule 52, SPEC §11 item 8)", () => {
  it("fees, the notice period and the alert window are settings, in their own group, and not public", () => {
    expect(SETTING_GROUPS).toContain("Leasing");
    for (const key of ["lease_ending_alert_days", "notice_period_days", "extension_fee_centavos", "early_move_out_fee_centavos"] as const) {
      expect(SETTINGS[key].group, key).toBe("Leasing");
      expect(SETTINGS[key].isPublic, key).toBe(false);
    }
    expect(SETTINGS.extension_fee_centavos.default).toBe(0);
    expect(SETTINGS.early_move_out_fee_centavos.default).toBe(0);
  });
});

describe("scheduled jobs of leasing (SPEC §8.3)", () => {
  it("rule 15: missing rent charges run before late fees and reminders; the lease alert is job 7", () => {
    expect(JOBS.create_missing_rent_charges).toBeTypeOf("function");
    expect(JOBS.alert_leases_ending).toBeTypeOf("function");
    expect(JOB_ORDER.indexOf("create_missing_rent_charges")).toBeLessThan(JOB_ORDER.indexOf("add_late_fees"));
    expect(JOB_ORDER.indexOf("alert_leases_ending")).toBe(6);
  });
});
