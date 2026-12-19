/**
 * Money is whole centavos. These helpers never use floating point:
 * typed pesos are parsed as text, and centavos are formatted with integer maths.
 */

const MAX_CENTAVOS = BigInt("100000000000000"); // ₱1 trillion: far above any real amount, and exact in a JS number

/** "5,000.50" → 500050. Null when the text is not a peso amount. */
export function pesosToCentavos(input: string): number | null {
  const text = input.replace(/[₱\s]/g, "");
  if (!/^(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?$/.test(text)) return null;
  const [whole, fraction = ""] = text.replace(/,/g, "").split(".");
  const centavos = BigInt(whole) * BigInt(100) + BigInt(fraction.padEnd(2, "0"));
  if (centavos > MAX_CENTAVOS) return null;
  return Number(centavos);
}

/** 500050 → "₱5,000.50". Accepts bigint, as money columns are bigint. */
export function formatPesos(centavos: number | bigint): string {
  const value = BigInt(centavos);
  const negative = value < BigInt(0);
  const absolute = negative ? -value : value;
  const whole = (absolute / BigInt(100)).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const fraction = (absolute % BigInt(100)).toString().padStart(2, "0");
  return `${negative ? "-" : ""}₱${whole}.${fraction}`;
}

/** 500050 → "5000.50", for putting a stored amount back into a form field. */
export function centavosToInput(centavos: number): string {
  return `${Math.trunc(centavos / 100)}.${String(centavos % 100).padStart(2, "0")}`;
}
