import type { Metadata } from "next";
import { Suspense } from "react";
import { KpiDashboard } from "@/components/kpi/dashboard";
import { Loading, PageHeading } from "@/components/ui";
import type { KpiKey } from "@/lib/kpi/definitions";

export const metadata: Metadata = { title: "Maintenance KPIs" };

const KEYS: readonly KpiKey[] = ["avg_ticket_resolution_hours", "open_blocking_tickets"];
const CHART: readonly KpiKey[] = ["avg_ticket_resolution_hours"];

export default function KpiMaintenancePage({ searchParams }: PageProps<"/admin/kpi/maintenance">) {
  return (
    <>
      <PageHeading title="Maintenance" lead="How fast tickets are resolved and how many still block a unit or bed." />
      <Suspense fallback={<Loading label="Loading the figures…" />}>
        <KpiDashboard path="/admin/kpi/maintenance" keys={KEYS} chartKey={CHART} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
