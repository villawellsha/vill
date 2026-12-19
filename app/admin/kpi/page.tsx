import type { Metadata } from "next";
import { Suspense } from "react";
import { KpiNav } from "@/components/kpi/kpi-nav";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { manilaDate } from "@/lib/dates";
import { KPIS, visibleKpis } from "@/lib/kpi/definitions";
import { formatKpi } from "@/lib/kpi/format";
import { asPerson, kpiBatch } from "@/lib/kpi/kpis";
import { periodOf } from "@/lib/kpi/periods";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "KPI" };

/** This month's figures for the KPIs of the viewer's role (rule 81), each from its one function (rule 70). */
async function Overview() {
  const viewer = await requireAccess("/admin/kpi");
  const month = periodOf("month", manilaDate(new Date()));
  const keys = visibleKpis(viewer);
  const figures = await kpiBatch(asPerson(await createClient()), keys.map((key) => ({ key, from: month.from, to: month.to })));
  return (
    <>
      <KpiNav viewer={viewer} />
      {keys.length === 0 ? (
        <EmptyState title="Nothing to show">There is no KPI for your role.</EmptyState>
      ) : figures === null ? (
        <Notice tone="error">The figures could not be loaded. Reload the page to try again.</Notice>
      ) : (
        <Card className="space-y-3">
          <h2 className="font-medium">{month.label} so far</h2>
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
            {figures.map((figure) => (
              <div key={figure.key} className="min-w-0">
                <dt className="break-words text-sm text-muted">{KPIS[figure.key].name}</dt>
                <dd className="break-words text-xl font-medium tabular-nums">{formatKpi(figure.value, KPIS[figure.key].unit)}</dd>
                {figure.target !== null ? <dd className="text-sm tabular-nums text-muted">Target {formatKpi(figure.target, KPIS[figure.key].unit)}</dd> : null}
              </div>
            ))}
          </dl>
        </Card>
      )}
    </>
  );
}

export default function KpiPage() {
  return (
    <>
      <PageHeading title="KPI" lead="The figures of the business, each worked out in one place." />
      <Suspense fallback={<Loading label="Loading the figures…" />}>
        <Overview />
      </Suspense>
    </>
  );
}
