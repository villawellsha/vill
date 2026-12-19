import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { KpiNav } from "@/components/kpi/kpi-nav";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDateTime, formatManilaDay } from "@/lib/dates";
import { isKpiKey, KPIS } from "@/lib/kpi/definitions";
import { formatKpi } from "@/lib/kpi/format";
import { periodOf } from "@/lib/kpi/periods";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "KPI alerts" };

/**
 * Rule 79: the alerts that fired, newest first. The row policy gives a person
 * only the alerts of KPIs their role may see (rule 81), so this page asks for
 * all of them and shows what comes back.
 */
async function Alerts() {
  const viewer = await requireAccess("/admin/kpi/alerts");
  const supabase = await createClient();
  const { data: alerts, error } = await supabase
    .from("kpi_alerts")
    .select("id, kpi_key, period_start, measured_from, measured_to, side, level, value, created_at")
    .order("created_at", { ascending: false })
    .limit(200);
  return (
    <>
      <KpiNav viewer={viewer} />
      <div className="space-y-4">
        <p className="text-sm text-muted">
          An alert fires once for a KPI in a month, when the daily check finds it past its alert level. Monthly totals are checked on the last completed month; figures on one day (arrears, deposits held, open blocking tickets, headcount) are checked as they stand.
          {viewer.role === "admin" ? (
            <>
              {" "}
              <Link href="/admin/kpi/settings" className="underline">
                Set the alert levels
              </Link>
              .
            </>
          ) : null}
        </p>
        {error || !alerts ? (
          <Notice tone="error">The alerts could not be loaded. Reload the page to try again.</Notice>
        ) : alerts.length === 0 ? (
          <EmptyState title="No alerts">Nothing has passed an alert level. With no alert levels set, none will.</EmptyState>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
            {alerts.map((row) => {
              const definition = isKpiKey(row.kpi_key) ? KPIS[row.kpi_key] : null;
              const when = definition?.timing === "as_of" ? `as of ${formatManilaDay(row.measured_to)}` : `for ${periodOf("month", row.measured_from).label}`;
              return (
                <li key={row.id} className="px-4 py-3 text-sm">
                  <p className="flex flex-wrap justify-between gap-x-4">
                    <span className="font-medium">{definition?.name ?? row.kpi_key}</span>
                    <span className="tabular-nums">{definition ? formatKpi(Number(row.value), definition.unit) : String(row.value)}</span>
                  </p>
                  <p className="break-words text-muted">
                    {row.side === "below" ? "Below" : "Above"} the alert level of {definition ? formatKpi(Number(row.level), definition.unit) : String(row.level)}, {when} · found {formatManilaDateTime(row.created_at)}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}

export default function KpiAlertsPage() {
  return (
    <>
      <PageHeading title="KPI alerts" lead="Figures that passed the level the admin set." />
      <Suspense fallback={<Loading label="Loading the alerts…" />}>
        <Alerts />
      </Suspense>
    </>
  );
}
