import type { Metadata } from "next";
import { Suspense } from "react";
import { KpiDashboard } from "@/components/kpi/dashboard";
import { Loading, PageHeading } from "@/components/ui";
import type { KpiKey } from "@/lib/kpi/definitions";

export const metadata: Metadata = { title: "Revenue KPIs" };

const KEYS: readonly KpiKey[] = ["rent_billed", "rent_collected", "collection_rate", "arrears", "deposit_liability", "revenue_per_available_unit"];
const CHART: readonly KpiKey[] = ["rent_collected"];

export default function KpiRevenuePage({ searchParams }: PageProps<"/admin/kpi/revenue">) {
  return (
    <>
      <PageHeading title="Revenue and collections" lead="Rent billed and collected, what is past due and what is held in deposits." />
      <Suspense fallback={<Loading label="Loading the figures…" />}>
        <KpiDashboard path="/admin/kpi/revenue" keys={KEYS} chartKey={CHART} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
