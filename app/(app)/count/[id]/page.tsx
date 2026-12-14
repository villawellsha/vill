import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { DocLink } from "@/components/movement-bits";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { requireSession } from "@/lib/auth";
import { countLines, getCountSession } from "@/lib/counts";
import { formatDateTime } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { withUnit } from "@/lib/qty";
import { cn } from "@/lib/utils";

export const metadata = { title: "Count" };

/** A posted or discarded count: read-only. */
export default async function CountSessionPage({ params }: { params: Promise<{ id: string }> }) {
  await requireSession();
  const id = Number((await params).id);
  const db = await getDb();
  const session = Number.isInteger(id) ? await getCountSession(db, id) : undefined;
  if (!session) notFound();
  if (session.status === "open") redirect("/count");
  const lines = await countLines(db, id);
  const posted = session.status === "posted";
  return (
    <>
      <PageHeader
        title={`Count ${session.docNo}`}
        description={`${session.scope === "all" ? "Everything" : session.category} · started ${formatDateTime(session.startedAt)} by ${session.startedBy} · ${posted ? "posted" : "discarded"} ${session.closedAt ? formatDateTime(session.closedAt) : ""} by ${session.closedBy ?? ""}`}
      >
        {posted ? <Badge tone="green">Posted</Badge> : <Badge tone="grey">Discarded</Badge>}
        <Link href="/count" className={buttonVariants({ variant: "outline" })}>Back to counts</Link>
      </PageHeader>
      <p className="mb-3 text-sm text-muted-foreground">
        This count is closed and read-only.{" "}
        {posted ? (session.variances > 0 ? <>Its adjustments are in the ledger as <DocLink docNo={session.docNo} />.</> : "It had no variances, so nothing was posted.") : "It was discarded, so nothing was posted."}
      </p>
      <Card>
        {lines.length === 0 ? (
          <EmptyState title="This count had no items" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Item</Th>
                <Th>Category</Th>
                <Th className="text-right">Expected</Th>
                <Th className="text-right">Actual</Th>
                <Th className="text-right">Variance</Th>
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.itemId}>
                  <Td className="min-w-40">
                    <Link prefetch={false} href={`/items/${l.itemId}`} className="font-medium text-primary underline underline-offset-2">{l.name}</Link>
                    <span className="block text-xs text-muted-foreground">{l.sku}</span>
                  </Td>
                  <Td className="whitespace-nowrap">{l.category}</Td>
                  <Td className="whitespace-nowrap text-right tabular">{withUnit(l.expected, l.unit)}</Td>
                  <Td className="whitespace-nowrap text-right tabular">{l.actual === null ? <span className="text-muted-foreground">not counted</span> : withUnit(l.actual, l.unit)}</Td>
                  <Td className={cn("whitespace-nowrap text-right tabular", l.variance && (l.variance < 0 ? "font-semibold text-red-800" : "font-semibold text-amber-800"))}>
                    {l.variance === null ? "" : l.variance === 0 ? "matches" : `${withUnit(l.variance, l.unit, true)} ${l.variance < 0 ? "short" : "over"}`}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
