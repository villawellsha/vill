import type { Metadata } from "next";
import { Suspense } from "react";
import { KpiNav } from "@/components/kpi/kpi-nav";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "KPI definitions" };

const CATEGORY: Record<string, string> = { occupancy: "Occupancy", revenue: "Revenue and collections", expenses: "Expenses and NOI", leads: "Leads funnel", maintenance: "Maintenance", hr: "HR" };

/** How each KPI is worked out (rule 70: one definition each). The row policy shows a person only the KPIs of their role. */
async function Definitions() {
  const viewer = await requireAccess("/admin/kpi/definitions");
  const supabase = await createClient();
  const { data, error } = await supabase.from("kpi_definitions").select("key, name, category, formula, timing, sort_order").order("sort_order");
  return (
    <>
      <KpiNav viewer={viewer} />
      {error || !data ? (
        <Notice tone="error">The definitions could not be loaded. Reload the page to try again.</Notice>
      ) : data.length === 0 ? (
        <EmptyState title="Nothing to show">There is no KPI for your role.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {data.map((row) => (
            <li key={row.key}>
              <Card>
                <h2 className="font-medium">{row.name}</h2>
                <p className="text-xs text-muted">
                  {CATEGORY[row.category] ?? row.category}
                  {row.timing === "as_of" ? " · a figure on one day, not a total over the period" : ""}
                </p>
                <p className="mt-2 break-words text-sm">{row.formula}</p>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

export default function KpiDefinitionsPage() {
  return (
    <>
      <PageHeading title="KPI definitions" lead="Each figure is worked out in one place, the same way on every screen, report, alert and email." />
      <Suspense fallback={<Loading label="Loading the definitions…" />}>
        <Definitions />
      </Suspense>
    </>
  );
}
