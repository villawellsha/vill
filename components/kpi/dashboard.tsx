import Link from "next/link";
import { KpiNav } from "@/components/kpi/kpi-nav";
import { buttonClass, Card, EmptyState, inputClass, Notice } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDay, manilaDate } from "@/lib/dates";
import { isUuid } from "@/lib/inventory/ids";
import { planDashboard, readDashboard, type ChartPoint, type DashboardCard } from "@/lib/kpi/dashboard";
import { canSeeKpi, KPIS, type KpiKey } from "@/lib/kpi/definitions";
import { change, formatKpi, meetsTarget } from "@/lib/kpi/format";
import { asPerson, kpiBatch } from "@/lib/kpi/kpis";
import { isOpenPeriod, PERIOD_KINDS, periodAt, readPeriod, shiftPeriod, type Period } from "@/lib/kpi/periods";
import { barWidths, detailLines } from "@/lib/kpi/present";
import { createClient } from "@/lib/supabase/server";

type Query = Record<string, string | string[] | undefined>;
type Note = { id: string; note_date: string; note: string; property_id: string | null };

const KIND_LABEL = { month: "Month", quarter: "Quarter", year: "Year" } as const;
const linkClass = "inline-flex min-h-11 items-center text-sm text-brand underline underline-offset-2";

function href(path: string, period: Period, propertyId: string | null) {
  const query = new URLSearchParams({ period: period.kind, at: periodAt(period) });
  if (propertyId) query.set("property", propertyId);
  return `${path}?${query.toString()}`;
}

function changeText(card: DashboardCard, earlier: number | null): string {
  const unit = KPIS[card.key].unit;
  const delta = change(card.current.value, earlier);
  if (delta === null || delta === 0) return "";
  const size = unit === "percent" ? `${Math.abs(delta).toLocaleString("en", { maximumFractionDigits: 1 })} points` : formatKpi(Math.abs(delta), unit);
  return ` (${delta > 0 ? "up" : "down"} ${size})`;
}

function KpiCard({ card, plan }: { card: DashboardCard; plan: { previous: Period; lastYear: Period } }) {
  const definition = KPIS[card.key];
  const met = meetsTarget(card.current.value, card.current.target, definition.direction);
  const lines = detailLines(card.key, card.current.detail);
  return (
    <Card className="h-full space-y-3">
      <div>
        <h3 className="break-words text-sm text-muted">{definition.name}</h3>
        <p className="break-words text-2xl font-medium tabular-nums">{formatKpi(card.current.value, definition.unit)}</p>
        {card.current.target !== null ? (
          <p className="text-sm tabular-nums">
            Target {formatKpi(card.current.target, definition.unit)}
            {met === null ? "" : met ? <span className="text-ok"> · met</span> : <span className="text-danger"> · not met</span>}
          </p>
        ) : null}
      </div>
      <dl className="space-y-1 text-sm">
        <div className="flex flex-wrap justify-between gap-x-3">
          <dt className="text-muted">{plan.previous.label}</dt>
          <dd className="tabular-nums">
            {formatKpi(card.previous.value, definition.unit)}
            {changeText(card, card.previous.value)}
          </dd>
        </div>
        <div className="flex flex-wrap justify-between gap-x-3">
          <dt className="text-muted">{plan.lastYear.label}</dt>
          <dd className="tabular-nums">
            {formatKpi(card.lastYear.value, definition.unit)}
            {changeText(card, card.lastYear.value)}
          </dd>
        </div>
      </dl>
      {lines.length > 0 ? (
        <dl className="space-y-1 border-t border-line pt-2 text-sm">
          {lines.map((line) => (
            <div key={line.label} className="flex flex-wrap justify-between gap-x-3">
              <dt className="text-muted">{line.label}</dt>
              <dd className="tabular-nums">{line.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
    </Card>
  );
}

function Chart({ chartKey, points, notes, properties }: { chartKey: KpiKey; points: ChartPoint[]; notes: Note[]; properties: Map<string, string> }) {
  const definition = KPIS[chartKey];
  const widths = barWidths(points.map((point) => point.value));
  return (
    <Card className="space-y-3">
      <h2 className="font-medium">{definition.name}, month by month</h2>
      <ol className="space-y-3">
        {points.map((point, index) => {
          const pinned = notes.filter((note) => note.note_date >= point.month.from && note.note_date <= point.month.to);
          return (
            <li key={point.month.from} className="text-sm">
              <div className="flex flex-wrap justify-between gap-x-3">
                <span>{point.month.label}</span>
                <span className="tabular-nums">{point.future ? "Not yet" : formatKpi(point.value, definition.unit)}</span>
              </div>
              <div className="mt-1 h-3 rounded bg-wash" aria-hidden="true">
                <div className={`h-3 rounded ${point.value !== null && point.value < 0 ? "bg-danger" : "bg-brand"}`} style={{ width: `${widths[index]}%` }} />
              </div>
              {pinned.length > 0 ? (
                <ul className="mt-1 space-y-0.5 text-xs text-muted">
                  {pinned.map((note) => (
                    <li key={note.id} className="break-words">
                      Note, {formatManilaDay(note.note_date)}
                      {note.property_id ? ` (${properties.get(note.property_id) ?? "one property"})` : ""}: {note.note}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

/**
 * One KPI page (SPEC §6.6): the period and property filters, each KPI with
 * its target, the previous period and the same period last year (rule 77),
 * and a month-by-month chart with the admin's notes (rule 80). Every figure
 * comes from lib/kpi/kpis.ts (rule 70); a KPI that is not for the viewer's
 * role is left out here and refused by the database (rule 81).
 */
export async function KpiDashboard({ path, keys, chartKey, searchParams }: { path: string; keys: readonly KpiKey[]; chartKey: readonly KpiKey[]; searchParams: Promise<Query> }) {
  const viewer = await requireAccess(path);
  const query = await searchParams;
  const today = manilaDate(new Date());
  const period = readPeriod(query, today);
  const property = typeof query.property === "string" && isUuid(query.property) ? query.property : null;
  const shown = keys.filter((key) => canSeeKpi(viewer, key));
  const plan = planDashboard(shown, chartKey.find((key) => shown.includes(key)) ?? null, period);
  const supabase = await createClient();
  const office = viewer.role === "staff" || viewer.role === "admin";
  const chartFrom = plan.months[0]?.from ?? period.from;
  const chartTo = plan.months[plan.months.length - 1]?.to ?? period.to;
  const [values, propertyRows, { data: noteRows }] = await Promise.all([
    kpiBatch(asPerson(supabase), plan.requests, property),
    office ? supabase.from("properties").select("id, name").order("name").then((result) => result.data) : supabase.rpc("hr_properties").then((result) => result.data),
    supabase.from("chart_annotations").select("id, note_date, note, property_id").gte("note_date", chartFrom).lte("note_date", chartTo).order("note_date"),
  ]);
  const properties = new Map((propertyRows ?? []).map((row) => [row.id, row.name]));
  const notes = (noteRows ?? []).filter((note) => property === null || note.property_id === null || note.property_id === property);
  const dashboard = values ? readDashboard(plan, values, today) : null;
  const open = isOpenPeriod(period, today);

  return (
    <>
      <KpiNav viewer={viewer} />
      <div className="space-y-4">
        <Card>
          <form method="get" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Show by</span>
              <select name="period" defaultValue={period.kind} className={inputClass}>
                {PERIOD_KINDS.map((kind) => (
                  <option key={kind} value={kind}>
                    {KIND_LABEL[kind]}
                  </option>
                ))}
              </select>
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">A month in it</span>
              <input type="month" name="at" defaultValue={periodAt(period)} placeholder="2027-01" pattern="\d{4}-\d{2}" className={inputClass} />
            </label>
            <label className="block text-sm">
              <span className="mb-1 block font-medium">Property</span>
              <select name="property" defaultValue={property ?? ""} className={inputClass}>
                <option value="">All properties</option>
                {[...properties].map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              </select>
            </label>
            <div className="flex items-end">
              <button type="submit" className={buttonClass("secondary")}>
                Show
              </button>
            </div>
          </form>
        </Card>

        <div className="flex flex-wrap items-center justify-between gap-x-4">
          <h2 className="text-lg font-medium">
            {period.label}
            {property ? ` · ${properties.get(property) ?? "One property"}` : ""}
          </h2>
          <div className="flex flex-wrap gap-x-5">
            <Link href={href(path, shiftPeriod(period, -1), property)} className={linkClass}>
              Earlier
            </Link>
            {open ? null : (
              <Link href={href(path, shiftPeriod(period, 1), property)} className={linkClass}>
                Later
              </Link>
            )}
          </div>
        </div>
        <p className="text-sm text-muted">
          {formatManilaDay(period.from)} to {formatManilaDay(period.to)}
          {open ? `. This period has not ended: figures are up to ${formatManilaDay(today)}.` : "."}
        </p>

        {shown.length === 0 ? (
          <EmptyState title="Nothing to show">There is no KPI on this page for your role.</EmptyState>
        ) : !dashboard ? (
          <Notice tone="error">The figures could not be loaded. Reload the page to try again.</Notice>
        ) : (
          <>
            {dashboard.cards.every((card) => card.current.value === null || card.current.value === 0) ? (
              <Notice>Nothing is recorded for this period yet. Figures appear as leases, payments, tickets and attendance are recorded.</Notice>
            ) : null}
            <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {dashboard.cards.map((card) => (
                <li key={card.key} className="min-w-0">
                  <KpiCard card={card} plan={plan} />
                </li>
              ))}
            </ul>
            {plan.chartKey ? <Chart chartKey={plan.chartKey} points={dashboard.chart} notes={notes} properties={properties} /> : null}
          </>
        )}
        <p className="text-sm text-muted">
          How each figure is worked out is on the{" "}
          <Link href="/admin/kpi/definitions" className="text-brand underline underline-offset-2">
            definitions page
          </Link>
          .
        </p>
      </div>
    </>
  );
}
