import type { Metadata } from "next";
import { Suspense } from "react";
import { FieldsForm } from "@/components/forms/fields-form";
import { KpiNav } from "@/components/kpi/kpi-nav";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDateTime, manilaDate } from "@/lib/dates";
import { isKpiKey, KPI_KEYS, KPIS } from "@/lib/kpi/definitions";
import { formatKpi } from "@/lib/kpi/format";
import { setKpiTargetAction } from "@/lib/kpi/target-actions";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "KPI targets" };

const monthLabel = (day: string) => new Intl.DateTimeFormat("en-PH", { timeZone: "UTC", year: "numeric", month: "long" }).format(new Date(`${day.slice(0, 10)}T00:00:00Z`));

/**
 * Rule 76: a target is a KPI, a property or all of them, a value and the
 * month it starts. Nothing is edited: a changed target is a new row, and the
 * old ones stay in the list below. Targets start empty; the admin enters them.
 */
async function Targets() {
  const viewer = await requireAccess("/admin/kpi/targets");
  const supabase = await createClient();
  const [{ data: targets, error }, { data: properties }] = await Promise.all([
    supabase.from("kpi_targets").select("id, kpi_key, property_id, effective_month, value, note, created_at").order("created_at", { ascending: false }).limit(200),
    supabase.from("properties").select("id, name").order("name"),
  ]);
  const property = new Map((properties ?? []).map((row) => [row.id, row.name]));
  return (
    <>
      <KpiNav viewer={viewer} />
      <div className="space-y-6">
        <section className="space-y-3 rounded-lg border border-line bg-paper p-4">
          <h2 className="font-medium">Set a target</h2>
          <FieldsForm
            action={setKpiTargetAction}
            fields={[
              { name: "kpi_key", label: "KPI", kind: "select", options: KPI_KEYS.map((key) => ({ value: key, label: KPIS[key].name })), wide: true },
              { name: "property_id", label: "Property", kind: "select", options: [{ value: "", label: "All properties together" }, ...(properties ?? []).map((row) => ({ value: row.id, label: row.name }))], wide: true },
              { name: "effective_month", label: "Starts in the month of", kind: "date", hint: "Any day of that month. The target counts from its first day." },
              { name: "value", label: "Target", kind: "text", optional: true, maxLength: 30, hint: "Pesos for a money KPI, otherwise a number (95 for 95%). Leave empty to end the target from that month." },
              { name: "note", label: "Note", kind: "text", optional: true, maxLength: 300, wide: true },
            ]}
            values={{ kpi_key: KPI_KEYS[0], property_id: "", effective_month: manilaDate(new Date()) }}
            submitLabel="Save the target"
            idPrefix="kpi-target-new"
          />
          <p className="text-sm text-muted">A target for one property and a target for all properties are separate. Each change is written to the audit log.</p>
        </section>
        <section className="space-y-2">
          <h2 className="font-medium">Targets set so far</h2>
          {error || !targets ? (
            <Notice tone="error">The targets could not be loaded. Reload the page to try again.</Notice>
          ) : targets.length === 0 ? (
            <EmptyState title="No targets yet">Dashboards show figures without a target until one is set here.</EmptyState>
          ) : (
            <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
              {targets.map((row) => (
                <li key={row.id} className="px-4 py-3 text-sm">
                  <p className="flex flex-wrap justify-between gap-x-4">
                    <span className="font-medium">{isKpiKey(row.kpi_key) ? KPIS[row.kpi_key].name : row.kpi_key}</span>
                    <span className="tabular-nums">{row.value === null ? "No target" : isKpiKey(row.kpi_key) ? formatKpi(Number(row.value), KPIS[row.kpi_key].unit) : String(row.value)}</span>
                  </p>
                  <p className="break-words text-muted">
                    {row.property_id ? (property.get(row.property_id) ?? "A property") : "All properties"} · from {monthLabel(row.effective_month)} · set {formatManilaDateTime(row.created_at)}
                    {row.note ? ` · ${row.note}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

export default function KpiTargetsPage() {
  return (
    <>
      <PageHeading title="KPI targets" lead="What each figure should reach, from a month on. Entered by the admin." />
      <Suspense fallback={<Loading label="Loading the targets…" />}>
        <Targets />
      </Suspense>
    </>
  );
}
