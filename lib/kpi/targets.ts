import { pesosToCentavos } from "@/lib/money";
import type { KpiUnit } from "./definitions";

/**
 * A typed target, in the unit of its KPI: pesos become centavos, the rest
 * are plain numbers with one decimal at most. Empty means "no target".
 */
export function parseTargetValue(typed: string, unit: KpiUnit): { ok: true; value: number | null } | { ok: false; message: string } {
  const text = typed.trim();
  if (text === "") return { ok: true, value: null };
  if (unit === "centavos") {
    const negative = text.startsWith("-");
    const centavos = pesosToCentavos(negative ? text.slice(1) : text);
    if (centavos === null) return { ok: false, message: "Enter an amount in pesos, for example 250000 or 250,000.50." };
    return { ok: true, value: negative ? -centavos : centavos };
  }
  if (!/^\d{1,9}(\.\d)?$/.test(text.replace(/%$/, ""))) return { ok: false, message: "Enter a number, with one decimal at most, for example 95 or 92.5." };
  const number = Number(text.replace(/%$/, ""));
  if (unit === "percent" && number > 1000) return { ok: false, message: "A percent target is from 0 to 1000." };
  return { ok: true, value: number };
}
