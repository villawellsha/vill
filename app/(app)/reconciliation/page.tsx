import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { Card, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { requireOwnerPage } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { asOfLabel } from "@/lib/suite/cache";
import { suite } from "@/lib/suite-app";
import { loadReconciliation } from "@/lib/suite-reads";
import { dismissShortfallAction, reconcileAction } from "./actions";

export const metadata = { title: "Reconciliation" };

/** SPEC-07 6.3: linked items whose quantity here differs from the shop's, with the two buttons. Owner and Manager. */
export default async function ReconciliationPage() {
  await requireOwnerPage();
  const data = await loadReconciliation(suite, await getDb());
  if (data.linkOn) suite.drainLater();
  const canAct = data.linkOn && data.answered;

  return (
    <>
      <PageHeader title="Reconciliation" description="Items sold in the shop: where this stockroom's number and the shop's number disagree, and sales the stockroom could not cover." />

      {!data.linkOn ? (
        <Card>
          <EmptyState title="The shop link is switched off">
            No address for the online shop is set on the server (<code>SUITE_URL_SHOP</code>), so there is nothing to compare with.
          </EmptyState>
        </Card>
      ) : (
        <>
          {!data.answered && (
            <p role="status" className="mb-4 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="shop-down">
              {data.stale
                ? `The shop did not answer just now. Showing its numbers as of ${asOfLabel(data.asOf)}; the buttons are off until it answers.`
                : "The shop did not answer, so its numbers cannot be shown yet. Nothing is lost: changes wait in the queue and are delivered when it is back."}
            </p>
          )}

          <Card className="mb-4">
            <CardHeader>
              <CardTitle>Numbers that differ</CardTitle>
              <span className="text-sm text-muted-foreground">
                {data.linkedItems} item{data.linkedItems === 1 ? "" : "s"} sold in the shop
              </span>
            </CardHeader>
            {data.differences.length === 0 ? (
              <EmptyState title={data.answered || data.stale ? "Nothing differs" : "Waiting for the shop"}>
                {data.answered || data.stale
                  ? data.waiting.length > 0
                    ? "Some items are waiting for a change to arrive (below)."
                    : "Every item sold in the shop shows the same number in both places."
                  : "The list appears when the shop answers."}
              </EmptyState>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Item</Th>
                    <Th className="text-right">Here</Th>
                    <Th className="text-right">Shop</Th>
                    <Th className="text-right">Difference</Th>
                    <Th>Which number is right?</Th>
                  </tr>
                </thead>
                <tbody>
                  {data.differences.map((row) => (
                    <tr key={row.itemId} data-testid="difference">
                      <Td className="min-w-40">
                        <Link prefetch={false} href={`/items/${row.itemId}`} className="font-medium text-primary underline underline-offset-2">{row.name}</Link>
                        <span className="block text-xs text-muted-foreground">{row.sku}{row.shortfall > 0 ? ` · ${row.shortfall} short on shop sales` : ""}</span>
                      </Td>
                      <Td className="text-right tabular">{row.inventory} {row.unit}</Td>
                      <Td className="text-right tabular">{row.shop} {row.unit}</Td>
                      <Td className="text-right font-medium tabular">{row.difference > 0 ? "+" : "−"}{Math.abs(row.difference)}</Td>
                      <Td className="min-w-72">
                        <div className="flex flex-wrap gap-2">
                          <ActionForm action={reconcileAction} messageClassName="max-w-xs" confirm={`Inventory is right: tell the shop to change ${row.name} from ${row.shop} to ${row.inventory}?`}>
                            <input type="hidden" name="itemId" value={row.itemId} />
                            <input type="hidden" name="side" value="inventory" />
                            <SubmitButton size="sm" variant="secondary" pendingText="…" disabled={!canAct}>Inventory is right</SubmitButton>
                          </ActionForm>
                          <ActionForm
                            action={reconcileAction}
                            messageClassName="max-w-xs"
                            confirm={`Shop is right: post an adjustment so ${row.name} goes from ${row.inventory} to ${row.shop} here?\n\nThis is posted to the ledger and cannot be edited.`}
                          >
                            <input type="hidden" name="itemId" value={row.itemId} />
                            <input type="hidden" name="side" value="shop" />
                            <SubmitButton size="sm" variant="outline" pendingText="…" disabled={!canAct}>Shop is right</SubmitButton>
                          </ActionForm>
                        </div>
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>

          {data.waiting.length > 0 && (
            <Card className="mb-4">
              <CardHeader>
                <CardTitle>Waiting for a change to arrive</CardTitle>
                <span className="text-sm text-muted-foreground">Compared once nothing is pending in either direction</span>
              </CardHeader>
              <ul className="divide-y divide-border text-sm">
                {data.waiting.map((row) => (
                  <li key={row.itemId} className="flex flex-wrap justify-between gap-2 px-4 py-2" data-testid="waiting">
                    <span className="font-medium">{row.name} <span className="font-normal text-muted-foreground">({row.sku})</span></span>
                    <span className="tabular text-muted-foreground">here {row.inventory} · shop {row.shop}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </>
      )}

      {data.shortfalls.length > 0 && (
        <Card className="mb-4 mt-4">
          <CardHeader>
            <CardTitle>Shop sales the stockroom could not cover</CardTitle>
            <span className="text-sm text-muted-foreground">The sale stands. Level the item above, or mark it as dealt with.</span>
          </CardHeader>
          <ul className="divide-y divide-border text-sm">
            {data.shortfalls.map((shortfall) => (
              <li key={shortfall.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-testid="shortfall">
                <p className="min-w-0 flex-1 basis-64">
                  <span className="font-medium">{shortfall.quantity} × {shortfall.name ?? shortfall.sku}</span>{" "}
                  <span className="text-muted-foreground">({shortfall.sku}) on order {shortfall.orderCode}, {formatDateTime(shortfall.createdAt)}</span>
                  <span className="block text-xs text-muted-foreground">{shortfall.reason}</span>
                </p>
                <ActionForm action={dismissShortfallAction} className="shrink-0" messageClassName="max-w-xs" confirm="Mark this shortfall as dealt with? It will leave this list.">
                  <input type="hidden" name="id" value={shortfall.id} />
                  <SubmitButton size="sm" variant="outline" pendingText="…">Mark as dealt with</SubmitButton>
                </ActionForm>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {data.linkOn && data.notInShop.length > 0 && (
        <p className="mt-4 text-sm text-muted-foreground">
          Marked “Sold in the shop” here but with no shop product of the same SKU: {data.notInShop.map((item) => `${item.name} (${item.sku})`).join(", ")}.
        </p>
      )}
      <p className="mt-4 text-xs text-muted-foreground">
        From the online shop{data.asOf ? `, as of ${asOfLabel(data.asOf)}` : ""}. Receipts, adjustments and counts here are sent to the shop as they are posted; a use recorded by hand for a shop item is not, and shows here as a difference.
      </p>
    </>
  );
}
