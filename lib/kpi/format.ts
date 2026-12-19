import { formatPesos } from "@/lib/money";
import type { KpiUnit } from "./definitions";

/** A KPI value as people read it. Null (nothing to divide by, nothing recorded) is a dash. */
export function formatKpi(value: number | null | undefined, unit: KpiUnit): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  switch (unit) {
    case "centavos":
      return formatPesos(Math.round(value));
    case "percent":
      return `${trim(value)}%`;
    case "days":
      return `${trim(value)} ${value === 1 ? "day" : "days"}`;
    case "hours":
      return `${trim(value)} h`;
    case "count":
      return Math.round(value).toLocaleString("en");
  }
}

/** One decimal at most, and none when it is zero: 92.5, 100, 0.3. */
function trim(value: number): string {
  return (Math.round(value * 10) / 10).toLocaleString("en", { maximumFractionDigits: 1 });
}

/** Whether a value meets its target, given which way is good. Null when either is missing. */
export function meetsTarget(value: number | null, target: number | null, direction: "up" | "down"): boolean | null {
  if (value === null || target === null) return null;
  return direction === "up" ? value >= target : value <= target;
}

/** The change from an earlier value, in the unit's own terms (points for a percent). Null when either is missing. */
export function change(value: number | null, earlier: number | null): number | null {
  if (value === null || earlier === null) return null;
  return Math.round((value - earlier) * 10) / 10;
}
