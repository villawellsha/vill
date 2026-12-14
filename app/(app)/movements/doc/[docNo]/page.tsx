import Link from "next/link";
import { notFound } from "next/navigation";
import { MovementTable } from "@/components/movement-table";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { requireSession } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { docMovements } from "@/lib/movements";
import { formatCentavos } from "@/lib/qty";

export const metadata = { title: "Document" };

export default async function DocPage({ params }: { params: Promise<{ docNo: string }> }) {
  const actor = await requireSession();
  const docNo = decodeURIComponent((await params).docNo);
  if (!/^[A-Z]{3}-\d{4}-\d{4,}$/.test(docNo)) notFound();
  const rows = await docMovements(await getDb(), actor.role, docNo);
  if (rows.length === 0) notFound();
  const owner = actor.role === "owner";
  const total = rows.reduce((sum, r) => sum + (r.valueCentavos ?? 0), 0);
  const head = rows[0];
  return (
    <>
      <PageHeader title={docNo} description={`${rows.length} line${rows.length === 1 ? "" : "s"} posted together on ${formatDateTime(head.at)} by ${head.actorName} (${head.actor})`}>
        <Link href="/movements" className={buttonVariants({ variant: "outline" })}>Back to the ledger</Link>
      </PageHeader>
      <Card>
        <MovementTable rows={rows} showCost={owner} linkDocs={false} />
        {owner && head.type !== "adjust" && (
          <CardContent className="border-t border-border text-right text-sm">
            Document value <span className="font-semibold tabular">{formatCentavos(total)}</span>
          </CardContent>
        )}
      </Card>
      <p className="mt-3 text-sm text-muted-foreground">Ledger entries cannot be edited or deleted. The owner corrects a mistake with an adjustment on the item card.</p>
    </>
  );
}
