import type { Metadata } from "next";
import { Suspense } from "react";
import { KpiDashboard } from "@/components/kpi/dashboard";
import { Loading, PageHeading } from "@/components/ui";
import type { KpiKey } from "@/lib/kpi/definitions";

export const metadata: Metadata = { title: "KPI" };

const KEYS: readonly KpiKey[] = ["occupancy_rate", "rent_collected", "collection_rate", "arrears", "net_operating_income", "open_blocking_tickets", "headcount", "attendance_rate"];
const CHART: readonly KpiKey[] = ["occupancy_rate", "attendance_rate"];

export default function KpiOverviewPage({ searchParams }: PageProps<"/admin/kpi">) {
  return (
    <>
      <PageHeading title="KPI overview" lead="The main figures of the business, each worked out in one place." />
      <Suspense fallback={<Loading label="Loading the figures…" />}>
        <KpiDashboard path="/admin/kpi" keys={KEYS} chartKey={CHART} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
