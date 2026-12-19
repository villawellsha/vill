import type { Sql } from "@/lib/db/sql";
import { formatManilaDay, manilaDate } from "@/lib/dates";
import { notify, type NotifyDeps } from "@/lib/notify/notify";
import { KPIS, type KpiKey } from "./definitions";
import { formatKpi } from "./format";
import { asSystem, kpiBatch, type KpiValue } from "./kpis";
import { lastWeek } from "./periods";

/**
 * Scheduled job 11 (SPEC §8.3, rule 81): on Monday, the summary of the week
 * before (Monday to Sunday, Manila) goes to the admins, each once. Every
 * figure comes from its one KPI function (rule 70). It holds money KPIs only:
 * no payroll figure and nobody's name. With no email provider set, notify()
 * writes it in-app and records that no email went out.
 */
export const WEEKLY_KPIS: readonly KpiKey[] = ["occupancy_rate", "vacant_days", "rent_billed", "rent_collected", "collection_rate", "arrears", "open_blocking_tickets"];

export function isMonday(day: string): boolean {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date)).getUTCDay() === 1;
}

export function weeklySummaryText(week: { from: string; to: string }, values: readonly KpiValue[]): { title: string; body: string } {
  const lines = values.map((item) => {
    const definition = KPIS[item.key];
    const target = item.target === null ? "" : ` (target ${formatKpi(item.target, definition.unit)})`;
    const asOf = definition.timing === "as_of" ? `, as of ${formatManilaDay(week.to)}` : "";
    return `${definition.name}${asOf}: ${formatKpi(item.value, definition.unit)}${target}`;
  });
  return {
    title: `Weekly summary: ${formatManilaDay(week.from)} to ${formatManilaDay(week.to)}`,
    body: [`All properties, ${formatManilaDay(week.from)} to ${formatManilaDay(week.to)}.`, ...lines].join("\n"),
  };
}

/** Returns how many summaries were newly written. Zero on any day but Monday, when switched off, and on a second run. */
export async function emailWeeklySummary(sql: Sql, now: Date, deps: NotifyDeps): Promise<number> {
  const today = manilaDate(now);
  if (!isMonday(today)) return 0;
  const [setting] = await sql.query<{ value: unknown }>("select value from rentals.kpi_settings where key = 'weekly_summary'");
  if (setting?.value === false || setting?.value === "false") return 0;
  const admins = await sql.query<{ id: string }>("select id from rentals.profiles where role = 'admin' order by id");
  if (admins.length === 0) return 0;
  const week = lastWeek(today);
  const values = await kpiBatch(asSystem(sql), WEEKLY_KPIS.map((key) => ({ key, from: week.from, to: week.to })));
  if (!values) throw new Error("The weekly figures could not be read.");
  const text = weeklySummaryText(week, values);
  let written = 0;
  for (const admin of admins) {
    const result = await notify(sql, { userId: admin.id, kind: "kpi.weekly_summary", ...text, link: "/admin/kpi", dedupeKey: `kpi:weekly:${week.from}` }, deps);
    if (result.status === "created") written += 1;
  }
  return written;
}
