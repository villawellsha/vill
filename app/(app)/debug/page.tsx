import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, Td, Th } from "@/components/ui/table";
import { requireFullOwnerPage } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { formatPeso, withUnit } from "@/lib/qty";
import { checkLedger } from "@/lib/stock";
import { rebuildAction } from "./actions";

export const metadata = { title: "Ledger check" };

export default async function DebugPage() {
  await requireFullOwnerPage();
  const db = await getDb();
  const [diffs, counts] = await Promise.all([
    checkLedger(db),
    db.get<{ items: number; movements: number }>("select (select count(*)::int from items) as items, (select count(*)::int from movements) as movements"),
  ]);
  return (
    <>
      <PageHeader
        title="Ledger check"
        description="Replays every movement in order and compares the result with each item's cached quantity and average cost."
      />
      <Card className="mb-4">
        <CardContent>
          {diffs.length === 0 ? (
            <p role="status" className="rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-900" data-testid="ledger-ok">
              <strong>All good.</strong> The cached quantity and average cost match the ledger for all {counts?.items ?? 0} items ({counts?.movements ?? 0} movements replayed).
            </p>
          ) : (
            <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900" data-testid="ledger-bad">
              <strong>{diffs.length} item{diffs.length === 1 ? "" : "s"} do not match the ledger.</strong> The ledger is the truth. Rebuild to overwrite the cached figures below with the replayed ones.
            </p>
          )}
        </CardContent>
      </Card>
      {diffs.length > 0 && (
        <Card className="mb-4">
          <CardHeader>
            <CardTitle>Differences</CardTitle>
          </CardHeader>
          <Table>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th className="text-right">Cached quantity</Th>
                <Th className="text-right">Ledger quantity</Th>
                <Th className="text-right">Cached avg cost</Th>
                <Th className="text-right">Ledger avg cost</Th>
              </tr>
            </thead>
            <tbody>
              {diffs.map((d) => (
                <tr key={d.itemId}>
                  <Td>
                    <Link href={`/items/${d.itemId}`} className="font-medium text-primary underline underline-offset-2">{d.name}</Link>
                    <span className="block text-xs text-muted-foreground">{d.sku}</span>
                  </Td>
                  <Td className="text-right tabular">{withUnit(d.cachedQty, d.unit)}</Td>
                  <Td className="text-right tabular font-semibold">{withUnit(d.ledgerQty, d.unit)}</Td>
                  <Td className="text-right tabular">{formatPeso(d.cachedAvg)}</Td>
                  <Td className="text-right tabular font-semibold">{formatPeso(d.ledgerAvg)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Rebuild from ledger</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-sm text-muted-foreground">
            Overwrites every item&rsquo;s cached quantity and average cost with the figures replayed from the ledger. Movements are never changed. On a healthy system this does nothing.
          </p>
          <ActionForm action={rebuildAction} confirm="Rebuild every item's cached quantity and average cost from the ledger?">
            <SubmitButton pendingText="Rebuilding…">Rebuild from ledger</SubmitButton>
          </ActionForm>
        </CardContent>
      </Card>
    </>
  );
}
