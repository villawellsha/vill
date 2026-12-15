import Link from "next/link";
import { notFound } from "next/navigation";
import { DocLink, SignedQty, SupplierOrPurpose, TypeBadge } from "@/components/movement-bits";
import { PageHeader } from "@/components/page-header";
import { KindBadge, StatusBadge } from "@/components/status";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { requireSession } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { getItem, itemHistory } from "@/lib/items";
import { formatCentavos, formatPeso, withUnit } from "@/lib/qty";
import { OwnerTools } from "./owner-tools";

export const metadata = { title: "Item" };

function Figure({ label, value, hint }: { label: string; value: React.ReactNode; hint?: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular">{value}</p>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export default async function ItemPage({ params }: { params: Promise<{ id: string }> }) {
  const actor = await requireSession();
  const owner = actor.role === "owner";
  const id = Number((await params).id);
  const db = await getDb();
  const item = Number.isInteger(id) ? await getItem(db, actor.role, id) : null;
  if (!item) notFound();
  const history = await itemHistory(db, actor.role, id);

  return (
    <>
      <PageHeader title={item.name} description={`${item.sku} · ${item.category}`}>
        <KindBadge kind={item.kind} />
        <StatusBadge status={item.status} />
        {item.soldInShop && <Badge tone="blue">Sold in the shop</Badge>}
        {owner && (
          <Link href={`/items/${item.id}/edit`} className={buttonVariants({ variant: "outline" })}>Edit</Link>
        )}
      </PageHeader>

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Figure label="On hand" value={withUnit(item.qty, item.unit)} />
        <Figure label="Minimum on hand" value={withUnit(item.minOnHand, item.unit)} hint={item.kind === "reusable" ? "Needed to operate" : "Reorder point"} />
        {owner && <Figure label="Average cost" value={formatPeso(item.avgCost ?? 0)} hint={`per ${item.unit}`} />}
        {owner && <Figure label="Stock value" value={formatCentavos(item.valueCentavos ?? 0)} />}
      </div>

      <Card className="mb-4">
        <CardContent className="text-sm">
          <span className="font-medium">Storage note: </span>
          {item.storageNote ?? <span className="text-muted-foreground">none</span>}
        </CardContent>
      </Card>

      {owner && <OwnerTools itemId={item.id} unit={item.unit} name={item.name} qty={item.qty} canCorrectCost={!actor.manager} />}

      <Card>
        <CardHeader>
          <CardTitle>Movement history</CardTitle>
          <span className="text-sm text-muted-foreground">{history.length} movement{history.length === 1 ? "" : "s"}, newest first</span>
        </CardHeader>
        {history.length === 0 ? (
          <EmptyState title="No movements yet">
            <Link href="/receive" className="text-primary underline underline-offset-4">Receive stock</Link> to start this item&rsquo;s ledger.
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>When</Th>
                <Th>Document</Th>
                <Th>Type</Th>
                <Th className="text-right">Quantity</Th>
                <Th className="text-right">Balance</Th>
                {owner && <Th className="text-right">Unit cost</Th>}
                <Th>Reference</Th>
                <Th>Supplier or purpose</Th>
                <Th>Reason / note</Th>
                <Th>Who</Th>
              </tr>
            </thead>
            <tbody>
              {history.map((m) => (
                <tr key={m.id}>
                  <Td className="whitespace-nowrap tabular">{formatDateTime(m.at)}</Td>
                  <Td><DocLink docNo={m.docNo} /></Td>
                  <Td><TypeBadge label={m.typeLabel} /></Td>
                  <Td className="text-right"><SignedQty qty={m.qtyDelta} unit={m.unit} /></Td>
                  <Td className="whitespace-nowrap text-right tabular">{withUnit(m.balance ?? 0, m.unit)}</Td>
                  {owner && <Td className="text-right tabular">{m.unitCost === null ? "" : formatPeso(m.unitCost)}</Td>}
                  <Td className="whitespace-nowrap">{m.refNo}</Td>
                  <Td className="whitespace-nowrap"><SupplierOrPurpose m={m} /></Td>
                  <Td className="min-w-40">{[m.reason, m.note].filter(Boolean).join(" · ")}</Td>
                  <Td className="whitespace-nowrap">{m.actorName} <span className="text-muted-foreground">({m.actor})</span></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
