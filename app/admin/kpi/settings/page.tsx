import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { FieldsForm } from "@/components/forms/fields-form";
import { KpiNav } from "@/components/kpi/kpi-nav";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDay, manilaDate } from "@/lib/dates";
import { isKpiKey, KPI_KEYS, KPIS } from "@/lib/kpi/definitions";
import { formatKpi } from "@/lib/kpi/format";
import { addChartAnnotationAction, removeChartAnnotationAction, setKpiAlertLevelAction, setWeeklySummaryAction } from "@/lib/kpi/settings-actions";
import { getEmailProvider } from "@/lib/notify/email";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "KPI settings and notes" };

type Level = { below?: number; above?: number };

/** The alert levels as stored: {"<kpi key>": {"below": n, "above": n}}. Anything else is ignored. */
function readLevels(value: unknown): [string, Level][] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, level]) => {
    if (!level || typeof level !== "object") return [];
    const { below, above } = level as Record<string, unknown>;
    return [[key, { below: typeof below === "number" ? below : undefined, above: typeof above === "number" ? above : undefined }] as [string, Level]];
  });
}

/**
 * Rules 78 to 81, the admin's side: alert levels (they start empty), the
 * weekly summary switch and the dated notes pinned to the charts. Every
 * change is one database function that writes the audit log.
 */
async function Settings() {
  const viewer = await requireAccess("/admin/kpi/settings");
  const supabase = await createClient();
  const [{ data: settings, error }, { data: notes }, { data: properties }] = await Promise.all([
    supabase.from("kpi_settings").select("key, value"),
    supabase.from("chart_annotations").select("id, note_date, note, property_id").order("note_date", { ascending: false }).limit(200),
    supabase.from("properties").select("id, name").order("name"),
  ]);
  if (error || !settings) {
    return (
      <>
        <KpiNav viewer={viewer} />
        <Notice tone="error">The settings could not be loaded. Reload the page to try again.</Notice>
      </>
    );
  }
  const levels = readLevels(settings.find((row) => row.key === "alert_levels")?.value);
  const weeklyOn = settings.find((row) => row.key === "weekly_summary")?.value !== false;
  const emailOn = getEmailProvider().configured;
  const property = new Map((properties ?? []).map((row) => [row.id, row.name]));
  const propertyOptions = [{ value: "", label: "All properties" }, ...(properties ?? []).map((row) => ({ value: row.id, label: row.name }))];
  return (
    <>
      <KpiNav viewer={viewer} />
      <div className="space-y-6">
        <section className="space-y-3 rounded-lg border border-line bg-paper p-4">
          <h2 className="font-medium">Alert levels</h2>
          <p className="text-sm text-muted">The admins get a message when a KPI goes below or above its level, once per KPI per month. No level, no alert.</p>
          <FieldsForm
            action={setKpiAlertLevelAction}
            fields={[
              { name: "kpi_key", label: "KPI", kind: "select", options: KPI_KEYS.map((key) => ({ value: key, label: KPIS[key].name })), wide: true },
              { name: "below", label: "Alert when below", kind: "text", optional: true, maxLength: 30, hint: "Pesos for a money KPI, otherwise a number (90 for 90%)." },
              { name: "above", label: "Alert when above", kind: "text", optional: true, maxLength: 30, hint: "Leave both empty to remove the alert level of this KPI." },
            ]}
            values={{ kpi_key: KPI_KEYS[0], below: "", above: "" }}
            submitLabel="Save the alert level"
            idPrefix="kpi-alert-level"
          />
          {levels.length === 0 ? (
            <p className="text-sm text-muted">No alert levels are set.</p>
          ) : (
            <ul className="divide-y divide-line rounded-md border border-line">
              {levels.map(([key, level]) => {
                const definition = isKpiKey(key) ? KPIS[key] : null;
                const show = (value: number) => (definition ? formatKpi(value, definition.unit) : String(value));
                return (
                  <li key={key} className="flex flex-wrap justify-between gap-x-4 px-3 py-2 text-sm">
                    <span className="font-medium">{definition?.name ?? key}</span>
                    <span className="text-muted">
                      {[level.below === undefined ? null : `below ${show(level.below)}`, level.above === undefined ? null : `above ${show(level.above)}`].filter(Boolean).join(" · ")}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="space-y-3 rounded-lg border border-line bg-paper p-4">
          <h2 className="font-medium">Weekly summary</h2>
          <p className="text-sm text-muted">
            Each Monday the admins get last week&apos;s occupancy, rent billed and collected, arrears and open blocking tickets. It is {weeklyOn ? "on" : "off"}.
          </p>
          {emailOn ? null : <Notice tone="info">Email is not set up, so the summary arrives as a message in the app only. Nothing is emailed.</Notice>}
          <ActionButton action={setWeeklySummaryAction} hidden={{ on: weeklyOn ? "false" : "true" }}>
            {weeklyOn ? "Switch the weekly summary off" : "Switch the weekly summary on"}
          </ActionButton>
        </section>

        <section className="space-y-3 rounded-lg border border-line bg-paper p-4">
          <h2 className="font-medium">Notes on the charts</h2>
          <p className="text-sm text-muted">A dated note, such as a rent change or a repair that closed a floor, shows under every chart that covers its date.</p>
          <FieldsForm
            action={addChartAnnotationAction}
            fields={[
              { name: "note_date", label: "Date", kind: "date" },
              { name: "property_id", label: "Property", kind: "select", options: propertyOptions },
              { name: "note", label: "Note", kind: "text", maxLength: 200, wide: true, hint: "3 to 200 characters. Do not put anyone's personal details here." },
            ]}
            values={{ note_date: manilaDate(new Date()), property_id: "", note: "" }}
            submitLabel="Pin the note"
            idPrefix="kpi-note-new"
          />
          {!notes || notes.length === 0 ? (
            <EmptyState title="No notes yet">Notes you pin appear here and on the charts.</EmptyState>
          ) : (
            <ul className="divide-y divide-line rounded-md border border-line">
              {notes.map((row) => (
                <li key={row.id} className="space-y-2 px-3 py-2 text-sm">
                  <p className="break-words">
                    <span className="font-medium">{formatManilaDay(row.note_date)}</span> · {row.property_id ? (property.get(row.property_id) ?? "A property") : "All properties"} · {row.note}
                  </p>
                  <ActionButton action={removeChartAnnotationAction} hidden={{ annotation_id: row.id }} confirm="Remove this note from the charts?">
                    Remove
                  </ActionButton>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

export default function KpiSettingsPage() {
  return (
    <>
      <PageHeading title="KPI settings and notes" lead="Alert levels, the weekly summary and notes on the charts. Admin only; every change is in the audit log." />
      <Suspense fallback={<Loading label="Loading the settings…" />}>
        <Settings />
      </Suspense>
    </>
  );
}
