import type { Metadata } from "next";
import { Suspense } from "react";
import { KpiDashboard } from "@/components/kpi/dashboard";
import { Loading, PageHeading } from "@/components/ui";
import type { KpiKey } from "@/lib/kpi/definitions";

export const metadata: Metadata = { title: "Leads KPIs" };

const KEYS: readonly KpiKey[] = ["inquiry_to_viewing_rate", "viewing_to_application_rate", "application_to_lease_rate"];
const CHART: readonly KpiKey[] = ["inquiry_to_viewing_rate"];

export default function KpiLeadsPage({ searchParams }: PageProps<"/admin/kpi/leads">) {
  return (
    <>
      <PageHeading title="Leads funnel" lead="How many inquiries become viewings, applications and leases." />
      <Suspense fallback={<Loading label="Loading the figures…" />}>
        <KpiDashboard path="/admin/kpi/leads" keys={KEYS} chartKey={CHART} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
