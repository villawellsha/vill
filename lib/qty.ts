// Quantities are whole thousandths inside the app (2.5 kg is 2500). These
// helpers are the only place that converts to and from what people type and
// read. Money helpers live here too: costs are pesos rounded to 4 decimals,
// values are whole centavos so sums are exact.

const QTY_PATTERN = /^\d+(\.\d{0,3})?$|^\.\d{1,3}$/;

/** "2.5" -> 2500. Null when it is not a number with up to 3 decimals. */
export function parseQty(text: string): number | null {
  const clean = text.trim().replace(/,/g, "");
  if (!QTY_PATTERN.test(clean)) return null;
  const [whole, fraction = ""] = clean.split(".");
  const value = Number(whole || "0") * 1000 + Number(fraction.padEnd(3, "0") || "0");
  return Number.isSafeInteger(value) ? value : null;
}

/** Like parseQty but accepts a leading + or - (for adjustments). */
export function parseSignedQty(text: string): number | null {
  const clean = text.trim();
  const sign = clean.startsWith("-") || clean.startsWith("−") ? -1 : 1;
  const value = parseQty(clean.replace(/^[+\-−]\s*/, ""));
  return value === null ? null : sign * value;
}

/** 2500 -> "2.5", 20000 -> "20", 1234000 -> "1,234". Needless zeros are dropped. */
export function formatQty(thousandths: number, signed = false): string {
  const negative = thousandths < 0;
  const abs = Math.abs(thousandths);
  const whole = Math.floor(abs / 1000).toLocaleString("en-US");
  const fraction = String(abs % 1000).padStart(3, "0").replace(/0+$/, "");
  const sign = negative ? "−" : signed && thousandths > 0 ? "+" : "";
  return `${sign}${whole}${fraction ? `.${fraction}` : ""}`;
}

/** 2500, "kg" -> "2.5 kg". Quantities always show their unit. */
export function withUnit(thousandths: number, unit: string, signed = false): string {
  return `${formatQty(thousandths, signed)} ${unit}`;
}

/** For number inputs and CSV cells: 2500 -> "2.5" with no separators or sign glyphs. */
export function qtyPlain(thousandths: number): string {
  const negative = thousandths < 0;
  const abs = Math.abs(thousandths);
  const fraction = String(abs % 1000).padStart(3, "0").replace(/0+$/, "");
  return `${negative ? "-" : ""}${Math.floor(abs / 1000)}${fraction ? `.${fraction}` : ""}`;
}

/**
 * Rounds half up on the number's shortest decimal form, the way a person
 * working it by hand would: 55.06175 -> 55.0618 even though the nearest
 * binary double sits a hair below the half.
 */
function roundTo(value: number, places: number): number {
  const text = String(value);
  if (!Number.isFinite(value) || text.includes("e")) {
    const factor = 10 ** places;
    return Math.round(value * factor) / factor;
  }
  return Number(`${Math.round(Number(`${text}e${places}`))}e-${places}`);
}

/** Costs are rounded to 4 decimals. */
export function round4(value: number): number {
  return roundTo(value, 4);
}

/** "1,234.50" -> 1234.5. Null when not a number of 0 or more, or over 4 decimals. */
export function parseCost(text: string): number | null {
  const clean = text.trim().replace(/[₱,\s]/g, "");
  if (!/^\d+(\.\d{0,4})?$|^\.\d{1,4}$/.test(clean)) return null;
  const value = Number(clean);
  return Number.isFinite(value) && value <= 1e9 ? round4(value) : null;
}

/** Peso value of a quantity at a unit cost, in whole centavos. */
export function valueCentavos(thousandths: number, unitCost: number): number {
  return roundTo((thousandths * unitCost) / 10, 0);
}

/** 123450 centavos -> "₱1,234.50". */
export function formatCentavos(centavos: number): string {
  const negative = centavos < 0;
  const text = (Math.abs(centavos) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${negative ? "−" : ""}₱${text}`;
}

/** A unit cost shown to people: 2 decimals. */
export function formatPeso(pesos: number): string {
  return formatCentavos(Math.round(pesos * 100));
}

/** Centavos as a plain number string for CSV: "1234.50". */
export function centavosPlain(centavos: number): string {
  return (centavos / 100).toFixed(2);
}
