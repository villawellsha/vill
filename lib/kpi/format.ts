import type { Unit, Value } from "./types";

// How numbers are shown, and how typed text becomes a number. Pure; safe on the client.

export const MISSING = "—";
const MINUS = "−";

const trim = (n: number, digits: number) => String(Number(n.toFixed(digits)));
const grouped = (n: number, digits = 0) => n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

function compactNumber(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 999_950) return `${trim(n / 1_000_000, 2)}M`;
  if (abs >= 1000) return `${trim(n / 1000, 1)}k`;
  return trim(n, Number.isInteger(n) ? 0 : 1);
}

/** The full figure: ₱64,300 · 70.0% · 12. */
export function formatValue(unit: Unit, value: Value): string {
  if (value === null) return MISSING;
  if (unit === "peso") return `₱${grouped(value, Number.isInteger(value) ? 0 : 2)}`;
  if (unit === "percent") return `${value.toFixed(1)}%`;
  return Number.isInteger(value) ? grouped(value) : grouped(value, 1);
}

/** The short figure for tiles: ₱64.3k · 70.0% · 12. */
export function formatCompact(unit: Unit, value: Value): string {
  if (value === null) return MISSING;
  if (unit === "peso") return `₱${compactNumber(value)}`;
  if (unit === "percent") return `${value.toFixed(1)}%`;
  return compactNumber(value);
}

/** Targets are set by hand, so they are shown as typed: 65% rather than 65.0%. */
export function formatTarget(unit: Unit, target: Value, compact = false): string {
  if (target === null) return MISSING;
  if (unit === "percent") return `${trim(target, 1)}%`;
  return compact ? formatCompact(unit, target) : formatValue(unit, target);
}

/** "+8.2", "−66.7", "0.0" */
export function signed(n: number, digits = 1): string {
  const text = Math.abs(n).toFixed(digits);
  if (Number(text) === 0) return text;
  return `${n > 0 ? "+" : MINUS}${text}`;
}

export const UNIT_SUFFIX: Record<Unit, string> = { peso: "₱", percent: "%", count: "#" };

/**
 * Reads what a person typed: "64,300", "₱64,300", "92.5%", " 12 ".
 * Returns null for an empty field (which means "missing", not zero) and
 * "invalid" for anything that is not a plain non-negative number.
 */
export function parseEntry(text: string): number | null | "invalid" {
  const cleaned = text.replace(/[₱%,\s]/g, "").replace(/^(php|p)/i, "");
  if (cleaned === "") return text.trim() === "" ? null : "invalid";
  if (!/^\d+(\.\d+)?$|^\.\d+$/.test(cleaned)) return "invalid";
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : "invalid";
}
