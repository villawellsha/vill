import type { Metadata } from "next";
import { Suspense } from "react";
import { KpiDashboard } from "@/components/kpi/dashboard";
import { Loading, PageHeading } from "@/components/ui";
import type { KpiKey } from "@/lib/kpi/definitions";

export const metadata: Metadata = { title: "Expense KPIs" };

const KEYS: readonly KpiKey[] = ["expenses_by_category", "net_operating_income"];
const CHART: readonly KpiKey[] = ["expenses_by_category"];

export default function KpiExpensesPage({ searchParams }: PageProps<"/admin/kpi/expenses">) {
  return (
    <>
      <PageHeading title="Expenses and net operating income" lead="What was spent, by category, and what is left of the rent collected." />
      <Suspense fallback={<Loading label="Loading the figures…" />}>
        <KpiDashboard path="/admin/kpi/expenses" keys={KEYS} chartKey={CHART} searchParams={searchParams} />
      </Suspense>
    </>
  );
}
