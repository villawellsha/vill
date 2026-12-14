import "server-only";
import { getContent } from "@/lib/repo/content";
import { listReviews } from "@/lib/repo/reviews";
import { getSettings } from "@/lib/repo/settings";
import type { Review, Settings, Stat } from "@/lib/types";

// What the public site is allowed to show. The honest-content rule lives here:
// in production, placeholder reviews and stats are never returned, so no page
// can render them by accident.

export const isProduction = () => process.env.NODE_ENV === "production";

export async function publicReviews(): Promise<Review[]> {
  return (await listReviews()).filter((r) => r.published && !(isProduction() && r.is_placeholder));
}

export async function publicStats(): Promise<Stat[]> {
  return (await getContent("stats")).filter((s) => s.value && s.label && !(isProduction() && s.is_placeholder));
}

/** Seed copy marks unknowns as "Placeholder: …". Production hides those passages. */
export function publicText(text: string): string {
  if (!isProduction()) return text;
  return text
    .split("\n")
    .map((line) => line.replace(/\s*Placeholder:.*$/i, "").trimEnd())
    .filter((line, i, all) => line !== "" || (i > 0 && all[i - 1] !== ""))
    .join("\n")
    .trim();
}

export function publicList(items: string[]): string[] {
  return isProduction() ? items.filter((i) => !/^placeholder:/i.test(i.trim())) : items;
}

/** "[Sample] Wi-Fi" → { text: "Wi-Fi", sample: true } */
export function parseInclusion(item: string): { text: string; sample: boolean } {
  const m = item.match(/^\[Sample\]\s*(.*)$/i);
  return m ? { text: m[1], sample: true } : { text: item, sample: false };
}

export function telHref(display: string): string {
  const digits = display.replace(/\D/g, "");
  if (digits.startsWith("09")) return `tel:+63${digits.slice(1)}`;
  if (digits.startsWith("02")) return `tel:+63${digits.slice(1)}`;
  if (digits.startsWith("63")) return `tel:+${digits}`;
  return `tel:${digits}`;
}

export function phones(s: Settings): { label: string; display: string; href: string }[] {
  return [
    { label: "Mobile", display: s.mobile_1 },
    { label: "Mobile", display: s.mobile_2 },
    { label: "Landline", display: s.landline },
  ]
    .filter((p) => p.display.trim())
    .map((p) => ({ ...p, href: telHref(p.display) }));
}

export function gcashIsSet(s: Settings): boolean {
  return /^\+?[\d\s-]{10,}$/.test(s.gcash_number.trim());
}

export { getSettings, getContent };
