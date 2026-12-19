import type { Metadata } from "next";
import { Suspense } from "react";
import { KpiDashboard } from "@/components/kpi/dashboard";
import { Loading, PageHeading } from "@/components/ui";
import type { KpiKey } from "@/lib/kpi/definitions";

export const metadata: Metadata = { title: "HR KPIs" };

const KEYS: readonly KpiKey[] = ["headcount", "attendance_rate", "late_rate", "leave_days_taken", "overtime_hours", "payroll_cost_ratio"];
const CHART: readonly KpiKey[] = ["attendance_rate"];

export default function KpiHrPage({ searchParams }: PageProps<"/admin/kpi/hr">) {
  return (
    <>
      <PageHeading title="HR" lead="Headcount, attendance, leave and overtime. Totals only: nobody is named and no pay is shown." />
      <Suspense fallback={<Loading label="Loading the figures…" />}>
        <KpiDashboard path="/admin/kpi/hr" keys={KEYS} chartKey={CHART} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
