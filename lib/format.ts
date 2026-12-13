/** 2500000 centavos -> "₱25,000.00" */
export function formatPeso(centavos: number): string {
  return `₱${(centavos / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** "25,000.50" or "25000.5" pesos -> centavos, or null when it is not a number. */
export function parsePeso(input: string): number | null {
  const cleaned = input.replace(/[₱,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(Number(cleaned) * 100);
}

export const digitsOnly = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "");

export type GovIdKind = "sss" | "philhealth" | "pagibig" | "tin";

export const GOV_ID: Record<GovIdKind, { label: string; lengths: number[]; groups: (len: number) => number[] }> = {
  sss: { label: "SSS", lengths: [10], groups: () => [2, 7, 1] },
  philhealth: { label: "PhilHealth", lengths: [12], groups: () => [2, 9, 1] },
  pagibig: { label: "Pag-IBIG", lengths: [12], groups: () => [4, 4, 4] },
  tin: { label: "TIN", lengths: [9, 12], groups: (len) => (len > 9 ? [3, 3, 3, 3] : [3, 3, 3]) },
};

/** Digits shown in the usual printed grouping. Odd lengths are shown as typed. */
export function formatGovId(kind: GovIdKind, digits: string | null | undefined): string {
  const d = digitsOnly(digits);
  if (!d) return "";
  if (!GOV_ID[kind].lengths.includes(d.length)) return d;
  const parts: string[] = [];
  let i = 0;
  for (const size of GOV_ID[kind].groups(d.length)) {
    parts.push(d.slice(i, i + size));
    i += size;
  }
  return parts.join("-");
}

/** A warning when the number of digits looks wrong, otherwise null. Never blocks a save. */
export function govIdWarning(kind: GovIdKind, digits: string | null | undefined): string | null {
  const d = digitsOnly(digits);
  if (!d) return null;
  const { label, lengths } = GOV_ID[kind];
  if (lengths.includes(d.length)) return null;
  return `${label} number has ${d.length} digits; expected ${lengths.join(" or ")}.`;
}

export function fullName(e: { first_name: string; middle_name?: string | null; last_name: string }): string {
  return `${e.last_name}, ${e.first_name}${e.middle_name ? ` ${e.middle_name.charAt(0)}.` : ""}`;
}

/** 135 -> "2h 15m", 17 -> "17m" */
export function formatMins(mins: number | null | undefined): string {
  if (mins === null || mins === undefined) return "";
  if (mins < 60) return `${mins}m`;
  return `${Math.floor(mins / 60)}h ${mins % 60}m`;
}
