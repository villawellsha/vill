import Link from "next/link";
import { DocLink, SignedQty } from "@/components/movement-bits";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { requireOwnerPage } from "@/lib/auth";
import { formatDate, formatDateTime, manilaToday } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { formatCentavos, formatPeso, withUnit } from "@/lib/qty";
import { losses, mostUsed, REPORTS, shoppingList, stockValueByCategory, unusedStock, usageByPurpose } from "@/lib/reports";

export const metadata = { title: "Reports" };

function ReportCard({ id, title, note, children }: { id: string; title: string; note: string; children: React.ReactNode }) {
  return (
    <Card id={id} className="mb-5 scroll-mt-4">
      <CardHeader>
        <div className="min-w-0">
          <CardTitle>{title}</CardTitle>
          <p className="text-sm text-muted-foreground">{note}</p>
        </div>
        <a href={`/reports/download?report=${id}`} download className={buttonVariants({ variant: "outline", size: "sm" })} data-testid={`csv-${id}`}>
          Download CSV
        </a>
      </CardHeader>
      {children}
    </Card>
  );
}

const pct = (value: number) => `${value.toFixed(1)}%`;
const Total = ({ children }: { children: React.ReactNode }) => <tr className="bg-muted font-semibold">{children}</tr>;

export default async function ReportsPage() {
  await requireOwnerPage();
  const db = await getDb();
  const today = manilaToday();
  const [shopping, usage, used, lost, value, unused] = await Promise.all([
    shoppingList(db), usageByPurpose(db, today), mostUsed(db, today), losses(db, today), stockValueByCategory(db), unusedStock(db, today),
  ]);
  return (
    <>
      <PageHeader title="Reports" description={`As of ${formatDate(today)}. Each report downloads as a CSV file that opens in Excel.`} />
      <nav aria-label="Reports on this page" className="mb-4 flex flex-wrap gap-2 text-sm">
        {REPORTS.map((r) => (
          <a key={r.key} href={`#${r.key}`} className="rounded-full border border-border bg-card px-3 py-1 hover:bg-muted">{r.title}</a>
        ))}
      </nav>

      <ReportCard id="shopping-list" title="Shopping list" note="Items at or below their minimum on hand, grouped by the supplier of their most recent receipt.">
        {shopping.count === 0 ? (
          <EmptyState title="Nothing to buy">
            No active item is at or below its minimum. Set minimums in <Link href="/settings#minimums" className="text-primary underline underline-offset-4">Settings</Link>.
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th className="text-right">On hand</Th>
                <Th className="text-right">Minimum</Th>
                <Th className="text-right">Shortfall</Th>
                <Th className="text-right">Last unit cost</Th>
                <Th className="text-right">Est. cost to restock</Th>
              </tr>
            </thead>
            {shopping.groups.map((group) => (
              <tbody key={group.supplier}>
                <tr>
                  <th colSpan={6} scope="colgroup" className="border-b border-border bg-accent px-3 py-2 text-left text-sm font-semibold text-accent-foreground">
                    {group.supplier} <span className="font-normal">· {group.rows.length} item{group.rows.length === 1 ? "" : "s"} · {formatCentavos(group.subtotalCentavos)}</span>
                  </th>
                </tr>
                {group.rows.map((r) => (
                  <tr key={r.itemId}>
                    <Td className="min-w-40">
                      <Link prefetch={false} href={`/items/${r.itemId}`} className="font-medium text-primary underline underline-offset-2">{r.name}</Link>
                      <span className="block text-xs text-muted-foreground">{r.sku}</span>
                    </Td>
                    <Td className="whitespace-nowrap text-right tabular">{r.qty === 0 ? <span className="font-semibold text-red-800">Out of stock</span> : withUnit(r.qty, r.unit)}</Td>
                    <Td className="whitespace-nowrap text-right tabular">{withUnit(r.minOnHand, r.unit)}</Td>
                    <Td className="whitespace-nowrap text-right tabular font-medium">{withUnit(r.shortfall, r.unit)}</Td>
                    <Td className="text-right tabular">{formatPeso(r.lastCost)}</Td>
                    <Td className="text-right tabular">{formatCentavos(r.estimateCentavos)}</Td>
                  </tr>
                ))}
              </tbody>
            ))}
            <tfoot>
              <Total>
                <Td colSpan={5}>Total to restock {shopping.count} item{shopping.count === 1 ? "" : "s"} to their minimum</Td>
                <Td className="text-right tabular">{formatCentavos(shopping.totalCentavos)}</Td>
              </Total>
            </tfoot>
          </Table>
        )}
      </ReportCard>

      <ReportCard id="usage-by-purpose" title="Usage by purpose (30 days)" note="Peso value of consumables used, by where they went.">
        {usage.totalCentavos === 0 ? (
          <EmptyState title="No uses in the last 30 days">
            <Link href="/use" className="text-primary underline underline-offset-4">Record a use</Link> and it will show here.
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Purpose</Th>
                <Th className="text-right">Value used</Th>
                <Th className="text-right">Share</Th>
                <Th className="w-1/3"><span className="sr-only">Share bar</span></Th>
              </tr>
            </thead>
            <tbody>
              {usage.rows.map((r) => (
                <tr key={r.purpose}>
                  <Td>{r.label}</Td>
                  <Td className="text-right tabular">{formatCentavos(r.valueCentavos)}</Td>
                  <Td className="text-right tabular">{pct(r.sharePct)}</Td>
                  <Td><span aria-hidden="true" className="block h-2 rounded-sm bg-primary" style={{ width: `${Math.max(r.sharePct, r.valueCentavos > 0 ? 1 : 0)}%` }} /></Td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <Total>
                <Td>Total</Td>
                <Td className="text-right tabular">{formatCentavos(usage.totalCentavos)}</Td>
                <Td className="text-right tabular">100.0%</Td>
                <Td />
              </Total>
            </tfoot>
          </Table>
        )}
      </ReportCard>

      <ReportCard id="most-used" title="Most used (30 days)" note="The top 20 consumables by quantity used.">
        {used.length === 0 ? (
          <EmptyState title="No uses in the last 30 days">
            <Link href="/use" className="text-primary underline underline-offset-4">Record a use</Link> and it will show here.
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th className="text-right">#</Th>
                <Th>Item</Th>
                <Th className="text-right">Quantity used</Th>
                <Th className="text-right">Value used</Th>
                <Th className="text-right">On hand now</Th>
              </tr>
            </thead>
            <tbody>
              {used.map((r, i) => (
                <tr key={r.itemId}>
                  <Td className="text-right tabular text-muted-foreground">{i + 1}</Td>
                  <Td className="min-w-40">
                    <Link prefetch={false} href={`/items/${r.itemId}`} className="font-medium text-primary underline underline-offset-2">{r.name}</Link>
                    <span className="block text-xs text-muted-foreground">{r.sku}</span>
                  </Td>
                  <Td className="whitespace-nowrap text-right tabular font-medium">{withUnit(r.usedQty, r.unit)}</Td>
                  <Td className="text-right tabular">{formatCentavos(r.valueCentavos)}</Td>
                  <Td className="whitespace-nowrap text-right tabular">{withUnit(r.qty, r.unit)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </ReportCard>

      <ReportCard id="losses" title="Losses and damage (90 days)" note="Every negative adjustment, including count variances. Missing towels and broken glassware show up here.">
        {lost.rows.length === 0 ? (
          <EmptyState title="No losses recorded in the last 90 days">
            Shortfalls appear here after a <Link href="/count" className="text-primary underline underline-offset-4">count</Link> or an adjustment on an item card.
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>When</Th>
                <Th>Document</Th>
                <Th>Item</Th>
                <Th className="text-right">Quantity</Th>
                <Th className="text-right">Value</Th>
                <Th>Reason</Th>
                <Th>Who</Th>
              </tr>
            </thead>
            <tbody>
              {lost.rows.map((r) => (
                <tr key={r.id}>
                  <Td className="whitespace-nowrap tabular">{formatDateTime(r.at)}</Td>
                  <Td><DocLink docNo={r.docNo} /></Td>
                  <Td className="min-w-40">{r.name}<span className="block text-xs text-muted-foreground">{r.sku}</span></Td>
                  <Td className="text-right"><SignedQty qty={r.qtyDelta} unit={r.unit} /></Td>
                  <Td className="text-right tabular">{formatCentavos(r.valueCentavos)}</Td>
                  <Td className="whitespace-nowrap">{r.reason}</Td>
                  <Td className="whitespace-nowrap">{r.actorName}</Td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <Total>
                <Td colSpan={4}>Total lost or damaged</Td>
                <Td className="text-right tabular">{formatCentavos(lost.totalCentavos)}</Td>
                <Td colSpan={2} />
              </Total>
            </tfoot>
          </Table>
        )}
      </ReportCard>

      <ReportCard id="stock-value" title="Stock value by category" note="Quantity on hand × average cost. The CSV also holds the unused consumables table.">
        {value.items === 0 ? (
          <EmptyState title="No items yet">
            <Link href="/items/new" className="text-primary underline underline-offset-4">Add the first item</Link> to see its value here.
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Category</Th>
                <Th className="text-right">Items</Th>
                <Th className="text-right">Stock value</Th>
                <Th className="text-right">Share</Th>
              </tr>
            </thead>
            <tbody>
              {value.rows.map((r) => (
                <tr key={r.category}>
                  <Td>{r.category}</Td>
                  <Td className="text-right tabular">{r.items}</Td>
                  <Td className="text-right tabular">{formatCentavos(r.valueCentavos)}</Td>
                  <Td className="text-right tabular">{pct(r.sharePct)}</Td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <Total>
                <Td>Total</Td>
                <Td className="text-right tabular">{value.items}</Td>
                <Td className="text-right tabular">{formatCentavos(value.totalCentavos)}</Td>
                <Td className="text-right tabular">{value.totalCentavos === 0 ? "0.0%" : "100.0%"}</Td>
              </Total>
            </tfoot>
          </Table>
        )}
        <div className="border-t border-border px-4 py-3">
          <h3 className="font-semibold">Unused consumables</h3>
          <p className="text-sm text-muted-foreground">In stock, with no receipt or use in the last 60 days. Adjustments do not count as activity.</p>
        </div>
        {unused.length === 0 ? (
          <EmptyState title="No unused stock">Every consumable in stock was received or used in the last 60 days.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th className="text-right">On hand</Th>
                <Th>Last receipt or use</Th>
                <Th className="text-right">Days since</Th>
                <Th className="text-right">Value tied up</Th>
              </tr>
            </thead>
            <tbody>
              {unused.map((r) => (
                <tr key={r.itemId}>
                  <Td className="min-w-40">
                    <Link prefetch={false} href={`/items/${r.itemId}`} className="font-medium text-primary underline underline-offset-2">{r.name}</Link>
                    <span className="block text-xs text-muted-foreground">{r.sku}</span>
                  </Td>
                  <Td className="whitespace-nowrap text-right tabular">{withUnit(r.qty, r.unit)}</Td>
                  <Td className="whitespace-nowrap">{formatDate(r.lastDate)}</Td>
                  <Td className="text-right tabular">{r.days}</Td>
                  <Td className="text-right tabular">{formatCentavos(r.valueCentavos)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </ReportCard>
    </>
  );
}
