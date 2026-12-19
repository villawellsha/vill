import { describe, expect, it } from "vitest";
import { chargeBalance, chargesOutstanding, formatReceiptNumber, isOverdue, paymentUnapplied } from "@/lib/billing/constants";

describe("billing helpers (rules 16, 37, 38)", () => {
  it("a receipt number is shown with six digits", () => {
    expect(formatReceiptNumber(123)).toBe("R-000123");
    expect(formatReceiptNumber(1234567)).toBe("R-1234567");
  });

  it("what is left on a charge is its amount less what was paid; a void charge owes nothing", () => {
    expect(chargeBalance({ amount_centavos: 516_129, paid_centavos: 200_000, status: "partial" })).toBe(316_129);
    expect(chargeBalance({ amount_centavos: 516_129, paid_centavos: 0, status: "void" })).toBe(0);
    // 316,129 + 1,000,000 = 1,316,129; the void one is left out.
    expect(
      chargesOutstanding([
        { amount_centavos: 516_129, paid_centavos: 200_000, status: "partial" },
        { amount_centavos: 1_000_000, paid_centavos: 0, status: "unpaid" },
        { amount_centavos: 500_000, paid_centavos: 0, status: "void" },
        { amount_centavos: 700_000, paid_centavos: 700_000, status: "paid" },
      ]),
    ).toBe(1_316_129);
  });

  it("money on a payment that is not applied or refunded", () => {
    // 5,516,129 − 5,000,000 applied − 100,000 refunded = 416,129.
    expect(paymentUnapplied({ amount_centavos: 5_516_129, applied_centavos: 5_000_000, refunded_centavos: 100_000, status: "confirmed" })).toBe(416_129);
    expect(paymentUnapplied({ amount_centavos: 100, applied_centavos: 0, refunded_centavos: 0, status: "pending_review" })).toBe(0);
  });

  it("a charge is overdue only after its due date and only while something is owed", () => {
    expect(isOverdue({ status: "unpaid", due_date: "2027-01-16" }, "2027-01-16")).toBe(false);
    expect(isOverdue({ status: "unpaid", due_date: "2027-01-16" }, "2027-01-17")).toBe(true);
    expect(isOverdue({ status: "paid", due_date: "2027-01-16" }, "2027-01-17")).toBe(false);
  });
});
