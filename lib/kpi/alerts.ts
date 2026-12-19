import type { Sql } from "@/lib/db/sql";
import { formatManilaDay } from "@/lib/dates";
import { notify, type NotifyDeps } from "@/lib/notify/notify";
import { isKpiKey, KPIS } from "./definitions";
import { formatKpi } from "./format";
import { periodOf } from "./periods";

/**
 * Scheduled job 10 (SPEC §8.3, rule 79). The database function works each
 * KPI out with its one function (rule 70) and writes an alert when it is past
 * the level the admin set, once per KPI per month. This then tells the
 * admins, once each: the de-duplication key of notify() is the KPI and the
 * month, so a second run, or a run after a failure, sends nothing twice.
 *
 * A message about a KPI that involves payroll cost says only that the level
 * was passed; the figure stays on the alerts list, behind the row policy.
 */
export type FiredAlert = { kpi_key: string; period_start: string; measured_from: string; measured_to: string; side: "below" | "above"; level: number; value: number };

export function alertText(alert: FiredAlert): { title: string; body: string } | null {
  if (!isKpiKey(alert.kpi_key)) return null;
  const definition = KPIS[alert.kpi_key];
  const when = definition.timing === "as_of" ? `as of ${formatManilaDay(alert.measured_to)}` : `for ${periodOf("month", alert.measured_from).label}`;
  const title = `KPI alert: ${definition.name}`;
  if (definition.audience === "payroll" || definition.audience === "money_payroll") {
    return { title, body: `${definition.name} ${when} has passed its alert level. Open the alerts list to see the figure.` };
  }
  return { title, body: `${definition.name} ${when} is ${formatKpi(Number(alert.value), definition.unit)}, ${alert.side} the alert level of ${formatKpi(Number(alert.level), definition.unit)}.` };
}

/** Returns how many messages were newly written. Running it again writes none. */
export async function checkKpiAlerts(sql: Sql, _now: Date, deps: NotifyDeps): Promise<number> {
  await sql.query("select rentals.check_kpi_alerts()");
  // This month's alerts and last month's: enough to finish a run that was cut short.
  const alerts = await sql.query<FiredAlert>(
    `select a.kpi_key, a.period_start::text, a.measured_from::text, a.measured_to::text, a.side, a.level::float8 as level, a.value::float8 as value
     from rentals.kpi_alerts a
     where a.period_start >= (date_trunc('month', rentals.manila_today()) - interval '1 month')::date
     order by a.period_start, a.kpi_key`,
  );
  if (alerts.length === 0) return 0;
  const admins = await sql.query<{ id: string }>("select id from rentals.profiles where role = 'admin' order by id");
  let written = 0;
  for (const alert of alerts) {
    const text = alertText(alert);
    if (!text) continue;
    for (const admin of admins) {
      const result = await notify(sql, { userId: admin.id, kind: "kpi.alert", ...text, link: "/admin/kpi/alerts", dedupeKey: `kpi:alert:${alert.kpi_key}:${alert.period_start}` }, deps);
      if (result.status === "created") written += 1;
    }
  }
  return written;
}
