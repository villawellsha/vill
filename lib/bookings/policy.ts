import type { PolicyTier } from "@/lib/supabase/database.types";

/**
 * Cancellation policies (rule 47), as a person reads and types them.
 * The database (rentals.policy_refund_percent) is what decides a refund;
 * the functions here print a policy and read the admin's form.
 */

/** Most days first, as a person reads it. */
export const sortTiers = (tiers: readonly PolicyTier[]): PolicyTier[] => [...tiers].sort((a, b) => b.min_days - a.min_days);

const days = (count: number) => `${count} ${count === 1 ? "day" : "days"}`;
const share = (percent: number) => (percent === 100 ? "all of the holding fee is returned" : percent === 0 ? "none of the holding fee is returned" : `${percent}% of the holding fee is returned`);

/** One plain sentence per tier: "7 days or more before move-in: all of the holding fee is returned". */
export function policyLines(tiers: readonly PolicyTier[]): string[] {
  const sorted = sortTiers(tiers);
  return sorted.map((tier, index) => {
    const above = index === 0 ? null : sorted[index - 1].min_days;
    const when =
      above === null
        ? tier.min_days === 0
          ? "At any time before move-in"
          : `${days(tier.min_days)} or more before move-in`
        : tier.min_days === 0
          ? `Fewer than ${days(above)} before move-in`
          : above - 1 === tier.min_days
            ? `${days(tier.min_days)} before move-in`
            : `From ${tier.min_days} to ${days(above - 1)} before move-in`;
    return `${when}: ${share(tier.refund_percent)}`;
  });
}

/** The same rule the database applies, for showing a figure before the person decides. Display only. */
export function refundPercent(tiers: readonly PolicyTier[], daysBefore: number): number {
  const left = Math.max(0, daysBefore);
  const match = sortTiers(tiers).find((tier) => tier.min_days <= left);
  return match ? match.refund_percent : 0;
}

/** For the admin's form: one tier per line, "days percent". */
export const tiersToText = (tiers: readonly PolicyTier[]): string => sortTiers(tiers).map((tier) => `${tier.min_days} ${tier.refund_percent}`).join("\n");

/** Reads the admin's lines. Returns the tiers, or a sentence saying what is wrong. */
export function readTiers(text: string): PolicyTier[] | string {
  const rows = text.split("\n").map((row) => row.trim()).filter(Boolean);
  if (rows.length === 0) return "Enter at least one line.";
  if (rows.length > 10) return "Use ten lines or fewer.";
  const tiers: PolicyTier[] = [];
  for (const row of rows) {
    const match = /^(\d{1,3})\s*(?:days?)?[\s,:=]+(\d{1,3})\s*%?$/i.exec(row);
    if (!match) return `"${row}" is not readable. Write the days, a space, then the percent: for example 7 50.`;
    const tier = { min_days: Number(match[1]), refund_percent: Number(match[2]) };
    if (tier.min_days > 365) return "Days go from 0 to 365.";
    if (tier.refund_percent > 100) return "A percent goes from 0 to 100.";
    if (tiers.some((other) => other.min_days === tier.min_days)) return `Two lines are for ${tier.min_days} days. Keep one.`;
    tiers.push(tier);
  }
  if (!tiers.some((tier) => tier.min_days === 0)) return "Add a line for 0 days, so every case is covered.";
  return sortTiers(tiers);
}
