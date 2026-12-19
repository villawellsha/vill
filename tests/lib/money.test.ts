import { describe, expect, it } from "vitest";
import { formatPesos, pesosToCentavos } from "@/lib/money";

describe("money", () => {
  it("turns typed pesos into whole centavos without floating point", () => {
    expect(pesosToCentavos("5000")).toBe(500_000);
    expect(pesosToCentavos("5,000.50")).toBe(500_050);
    expect(pesosToCentavos("₱ 1,234.5")).toBe(123_450);
    expect(pesosToCentavos("0.07")).toBe(7);
    expect(pesosToCentavos("19.99")).toBe(1_999);
    expect(pesosToCentavos("1.10")).toBe(110);
  });

  it("refuses anything that is not a peso amount", () => {
    for (const value of ["", "abc", "-5", "1.005", "1e3", "1,00", "12.", ".5", "99999999999999"]) {
      expect(pesosToCentavos(value), value).toBeNull();
    }
  });

  it("shows centavos as pesos", () => {
    expect(formatPesos(500_000)).toBe("₱5,000.00");
    expect(formatPesos(7)).toBe("₱0.07");
    expect(formatPesos(123_456_789)).toBe("₱1,234,567.89");
    expect(formatPesos(BigInt("900000000000000001"))).toBe("₱9,000,000,000,000,000.01");
  });
});
