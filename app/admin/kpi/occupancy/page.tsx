import type { Metadata } from "next";
import { Suspense } from "react";
import { KpiDashboard } from "@/components/kpi/dashboard";
import { Loading, PageHeading } from "@/components/ui";
import type { KpiKey } from "@/lib/kpi/definitions";

export const metadata: Metadata = { title: "Occupancy KPIs" };

const KEYS: readonly KpiKey[] = ["occupancy_rate", "vacant_days", "avg_days_to_rent"];
const CHART: readonly KpiKey[] = ["occupancy_rate"];

export default function KpiOccupancyPage({ searchParams }: PageProps<"/admin/kpi/occupancy">) {
  return (
    <>
      <PageHeading title="Occupancy" lead="How full the units and beds are, from the daily occupancy record." />
      <Suspense fallback={<Loading label="Loading the figures…" />}>
        <KpiDashboard path="/admin/kpi/occupancy" keys={KEYS} chartKey={CHART} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
