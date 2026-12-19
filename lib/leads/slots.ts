import { isIsoDate, manilaDate } from "@/lib/dates";
import { isUuid } from "@/lib/inventory/ids";

/**
 * A viewing time typed as a Manila date and two clock times, as the two
 * instants to store. Manila is UTC+8 all year (no daylight saving).
 */
export function manilaSlotTimes(date: string, start: string, end: string): { startsAt: string; endsAt: string } {
  if (!isIsoDate(date) || !/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) {
    throw new Error("manilaSlotTimes: not a date and two times.");
  }
  return {
    startsAt: new Date(`${date}T${start}:00+08:00`).toISOString(),
    endsAt: new Date(`${date}T${end}:00+08:00`).toISOString(),
  };
}

const clock = new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit" });

/** "9:00 AM to 10:30 AM", in Manila time. */
export function slotClock(startsAt: string, endsAt: string): string {
  return `${clock.format(new Date(startsAt))} to ${clock.format(new Date(endsAt))}`;
}

/** Slots grouped by their Manila calendar day, in the order given. */
export function groupByManilaDay<T extends { starts_at: string }>(slots: readonly T[]): { day: string; slots: T[] }[] {
  const groups: { day: string; slots: T[] }[] = [];
  for (const slot of slots) {
    const day = manilaDate(new Date(slot.starts_at));
    const last = groups[groups.length - 1];
    if (last && last.day === day) last.slots.push(slot);
    else groups.push({ day, slots: [slot] });
  }
  return groups;
}

export type Target = { unitId: string | null; bedId: string | null };

/** The value of a "which place" choice: "", "unit:<id>" or "bed:<id>". */
export function parseTarget(value: string): Target | "invalid" {
  if (value === "") return { unitId: null, bedId: null };
  const [kind, id, ...rest] = value.split(":");
  if (rest.length > 0 || !isUuid(id)) return "invalid";
  if (kind === "unit") return { unitId: id, bedId: null };
  if (kind === "bed") return { unitId: null, bedId: id };
  return "invalid";
}
