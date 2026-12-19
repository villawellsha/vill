import Link from "next/link";
import { Suspense } from "react";
import { Card, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDay } from "@/lib/dates";
import { STATUS_LABELS, STATUSES } from "@/lib/inventory/constants";
import { KPIS } from "@/lib/kpi/definitions";
import { formatKpi } from "@/lib/kpi/format";
import { asPerson, kpiBatch } from "@/lib/kpi/kpis";
import { operationsDashboard } from "@/lib/kpi/operations";
import { periodOf } from "@/lib/kpi/periods";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

const linkClass = "inline-flex min-h-11 items-center text-sm text-brand underline underline-offset-2";

function Figure({ label, value, detail }: { label: string; value: string; detail?: string }) {
  return (
    <div>
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="text-2xl font-medium tabular-nums">{value}</dd>
      {detail ? <dd className="text-sm tabular-nums text-muted">{detail}</dd> : null}
    </div>
  );
}

function Movements({ rows, empty }: { rows: readonly { day: string; property: string; place: string; kind?: string }[]; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted">{empty}</p>;
  return (
    <ul className="divide-y divide-line text-sm">
      {rows.map((row, index) => (
        <li key={index} className="flex flex-wrap justify-between gap-x-4 py-2">
          <span className="min-w-0 break-words">
            {row.property} · {row.place}
            {row.kind === "hold" ? " (hold, not yet a lease)" : ""}
          </span>
          <span className="text-muted">{formatManilaDay(row.day)}</span>
        </li>
      ))}
    </ul>
  );
}

/** SPEC §6.3. Every figure comes from lib/kpi/operations.ts (rule 70). */
async function Overview() {
  const viewer = await requireAccess("/admin");
  const supabase = await createClient();
  const data = await operationsDashboard(supabase);
  if (!data) return <Notice tone="error">The dashboard could not be loaded. Reload the page to try again.</Notice>;
  const office = viewer.role === "staff" || viewer.role === "admin";
  // Rule 70: the same KPI functions as the reports and the KPI pages, for this month.
  const month = periodOf("month", data.today);
  const monthKeys = ["occupancy_rate", "rent_billed", "rent_collected", "collection_rate"] as const;
  const monthFigures = office ? await kpiBatch(asPerson(supabase), monthKeys.map((key) => ({ key, from: month.from, to: month.to }))) : null;
  const count = (value: number | undefined) => (value ?? 0).toLocaleString("en");
  const totalPlaces = Object.values(data.places).reduce((sum, value) => sum + value, 0);

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        {formatManilaDay(data.today)}. &ldquo;This week&rdquo; is today to {formatManilaDay(data.week_end)}.
        {office ? "" : " You see the properties you are assigned to."}
      </p>

      <Card className="space-y-3">
        <h2 className="font-medium">Units and beds by status</h2>
        {totalPlaces === 0 ? (
          <p className="text-sm text-muted">No unit or bed yet.</p>
        ) : (
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {STATUSES.filter((status) => (data.places[status] ?? 0) > 0).map((status) => (
              <Figure key={status} label={STATUS_LABELS[status]} value={count(data.places[status])} />
            ))}
          </dl>
        )}
        <Link href="/admin/inventory" className={linkClass}>
          Open inventory
        </Link>
      </Card>

      {office ? (
        <Card className="space-y-3">
          <h2 className="font-medium">{month.label} so far</h2>
          {monthFigures ? (
            <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {monthFigures.map((figure) => (
                <Figure key={figure.key} label={KPIS[figure.key].name} value={formatKpi(figure.value, KPIS[figure.key].unit)} />
              ))}
            </dl>
          ) : (
            <p className="text-sm text-muted">These figures could not be loaded. Reload the page to try again.</p>
          )}
          <div className="flex flex-wrap gap-x-5">
            <Link href="/admin/kpi" className={linkClass}>
              Open the KPI pages
            </Link>
            <Link href={`/admin/reports/occupancy?from=${month.from}&to=${data.today}`} className={linkClass}>
              Occupancy report
            </Link>
            <Link href={`/admin/reports/collections?from=${month.from}&to=${data.today}`} className={linkClass}>
              Collections report
            </Link>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="space-y-2">
          <h2 className="font-medium">Arrivals this week ({count(data.arrivals_count)})</h2>
          <Movements rows={data.arrivals} empty="Nobody is due to move in this week." />
          <Link href="/admin/check-in" className={linkClass}>
            Open check-in
          </Link>
        </Card>
        <Card className="space-y-2">
          <h2 className="font-medium">Move-outs this week ({count(data.move_outs_count)})</h2>
          <Movements rows={data.move_outs} empty="No lease ends this week." />
          <Link href="/admin/checklists" className={linkClass}>
            Open checklists
          </Link>
        </Card>
      </div>

      {data.money ? (
        <Card className="space-y-3">
          <h2 className="font-medium">Money</h2>
          <dl className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <Figure label="Charges due this week" value={count(data.due_this_week_count)} detail={formatPesos(data.due_this_week_centavos ?? 0)} />
            <Figure label="Charges overdue" value={count(data.overdue_count)} detail={formatPesos(data.overdue_centavos ?? 0)} />
            <Figure label="Proofs to review" value={count(data.proofs_to_review)} />
          </dl>
          <div className="flex flex-wrap gap-x-5">
            <Link href="/admin/finance" className={linkClass}>
              What is owed
            </Link>
            <Link href="/admin/finance/proofs" className={linkClass}>
              Proofs to review
            </Link>
            <Link href="/admin/reports" className={linkClass}>
              Reports
            </Link>
          </div>
        </Card>
      ) : null}

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="space-y-3">
          <h2 className="font-medium">Maintenance</h2>
          <dl className="grid grid-cols-2 gap-4">
            <Figure label="Open tickets" value={count(data.open_tickets)} />
            <Figure label="Blocking a unit or bed" value={count(data.blocking_tickets)} />
          </dl>
          <Link href="/admin/maintenance" className={linkClass}>
            Open maintenance
          </Link>
        </Card>
        <Card className="space-y-3">
          <h2 className="font-medium">Ending soon</h2>
          <dl className="grid grid-cols-2 gap-4">
            <Figure label="Leases ending within 30 days" value={count(data.expiring_leases)} />
            <Figure label="Holds lapsing within 48 hours" value={count(data.expiring_holds)} />
          </dl>
          {office ? (
            <div className="flex flex-wrap gap-x-5">
              <Link href="/admin/leases" className={linkClass}>
                Open leases
              </Link>
              <Link href="/admin/bookings" className={linkClass}>
                Open applications and holds
              </Link>
            </div>
          ) : null}
        </Card>
      </div>
    </div>
  );
}

export default function AdminPage() {
  return (
    <>
      <PageHeading title="Operations" />
      <Suspense fallback={<Loading label="Loading the dashboard…" />}>
        <Overview />
      </Suspense>
    </>
  );
}
