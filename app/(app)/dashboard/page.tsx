import { BookingPrompts } from "@/components/suite/booking-prompts";
import Link from "next/link";
import { DocLink, SignedQty, TypeBadge } from "@/components/movement-bits";
import { PageHeader } from "@/components/page-header";
import { SampleDataNote } from "@/components/status";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/table";
import { ValueChart } from "@/components/value-chart";
import { requireOwnerPage } from "@/lib/auth";
import { dashboard } from "@/lib/dashboard";
import { formatDate, formatDateTime, manilaToday } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { getMeta } from "@/lib/db-core";
import { formatCentavos } from "@/lib/qty";

export const metadata = { title: "Dashboard" };

function Tile({ label, value, children, href }: { label: string; value: React.ReactNode; children?: React.ReactNode; href?: string }) {
  const body = (
    <>
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular">{value}</p>
      {children && <div className="mt-1 text-sm text-muted-foreground">{children}</div>}
    </>
  );
  return href ? (
    <Link href={href} className="block rounded-lg border border-border bg-card p-4 hover:border-primary">{body}</Link>
  ) : (
    <div className="rounded-lg border border-border bg-card p-4">{body}</div>
  );
}

export default async function DashboardPage() {
  await requireOwnerPage();
  const db = await getDb();
  const today = manilaToday();
  const [data, seeded] = await Promise.all([dashboard(db, today), getMeta(db, "seeded")]);
  return (
    <>
      <PageHeader title="Dashboard" description={`Today is ${formatDate(today)} (Manila time).`} />
      {data.ledgerDiffs > 0 && (
        <p role="alert" className="mb-4 rounded-md border border-red-400 bg-red-50 px-3 py-3 text-sm font-medium text-red-900" data-testid="ledger-banner">
          {data.ledgerDiffs} item{data.ledgerDiffs === 1 ? "" : "s"} no longer match the ledger. Quantities shown may be wrong.{" "}
          <Link href="/debug" className="underline underline-offset-2">Open the ledger check and rebuild</Link>.
        </p>
      )}
      <BookingPrompts db={db} />
      {seeded && <SampleDataNote />}
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Active items" value={data.activeItems} href="/items">
          {data.activeItems === 0 ? "Add the first item" : "Open the items list"}
        </Tile>
        <Tile label="Total stock value" value={formatCentavos(data.totalValueCentavos)}>
          <span className="block">Consumable {formatCentavos(data.consumableValueCentavos)}</span>
          <span className="block">Reusable {formatCentavos(data.reusableValueCentavos)}</span>
        </Tile>
        <Tile label="Low on stock" value={<span data-testid="low-count">{data.lowCount}</span>} href="/reports#shopping-list">
          {data.lowCount === 0 ? "Nothing at or below its minimum" : "At or below minimum. Open the shopping list"}
        </Tile>
        <Tile label="Movements today" value={data.todayCount} href="/movements">
          Open the ledger
        </Tile>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Value in and out, last 7 days</CardTitle>
          </CardHeader>
          <CardContent>
            <ValueChart days={data.chart} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Latest movements today</CardTitle>
          </CardHeader>
          {data.latest.length === 0 ? (
            <EmptyState title="Nothing posted today">
              <Link href="/receive" className="text-primary underline underline-offset-4">Receive supplies</Link> or{" "}
              <Link href="/use" className="text-primary underline underline-offset-4">record a use</Link>.
            </EmptyState>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {data.latest.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 px-4 py-2">
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{m.itemName}</span>
                    <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <TypeBadge label={m.typeLabel} /> <DocLink docNo={m.docNo} /> {formatDateTime(m.at).split(", ")[1]} · {m.actorName}
                    </span>
                  </span>
                  <SignedQty qty={m.qtyDelta} unit={m.unit} />
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
    </>
  );
}
