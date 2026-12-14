import Link from "next/link";
import { DocLink } from "@/components/movement-bits";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { requireSession } from "@/lib/auth";
import { countLines, listCountSessions, openCountSession } from "@/lib/counts";
import { formatDateTime } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { listCategories } from "@/lib/settings";
import { CountGrid } from "./count-grid";
import { StartCountForm } from "./start-form";

export const metadata = { title: "Count" };

export default async function CountPage() {
  await requireSession();
  const db = await getDb();
  const open = await openCountSession(db);

  if (open) {
    const lines = await countLines(db, open.id);
    return (
      <>
        <PageHeader
          title={`Count ${open.docNo}`}
          description={`${open.scope === "all" ? "Everything" : open.category} · started ${formatDateTime(open.startedAt)} by ${open.startedBy}. Leave a line blank if you did not count it.`}
        >
          <Badge tone="amber">Open</Badge>
        </PageHeader>
        <CountGrid key={open.id} sessionId={open.id} docNo={open.docNo} lines={lines} />
      </>
    );
  }

  const [categories, sessions, itemCount] = await Promise.all([
    listCategories(db),
    listCountSessions(db),
    db.get<{ n: number }>("select count(*)::int as n from items where active or qty > 0"),
  ]);
  return (
    <>
      <PageHeader title="Count" description="Count what is physically there. Differences post as adjustments with the reason “count variance”." />
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Start a count</CardTitle>
        </CardHeader>
        {(itemCount?.n ?? 0) === 0 ? (
          <EmptyState title="Nothing to count yet">There are no active items. The owner adds them under Items first.</EmptyState>
        ) : (
          <CardContent>
            <StartCountForm categories={categories} />
          </CardContent>
        )}
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Past counts</CardTitle>
        </CardHeader>
        {sessions.length === 0 ? (
          <EmptyState title="No counts yet">Start one above. A good time is after a big event: count the linens and the chairs.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Count</Th>
                <Th>Scope</Th>
                <Th>Status</Th>
                <Th>Started</Th>
                <Th>Closed</Th>
                <Th className="text-right">Counted</Th>
                <Th className="text-right">Variances</Th>
                <Th>Ledger</Th>
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <Td>
                    <Link href={`/count/${s.id}`} className="whitespace-nowrap font-medium text-primary underline underline-offset-2">{s.docNo}</Link>
                  </Td>
                  <Td className="whitespace-nowrap">{s.scope === "all" ? "Everything" : s.category}</Td>
                  <Td>{s.status === "posted" ? <Badge tone="green">Posted</Badge> : <Badge tone="grey">Discarded</Badge>}</Td>
                  <Td className="whitespace-nowrap">{formatDateTime(s.startedAt)} · {s.startedBy}</Td>
                  <Td className="whitespace-nowrap">{s.closedAt ? `${formatDateTime(s.closedAt)} · ${s.closedBy}` : ""}</Td>
                  <Td className="text-right tabular">{s.counted} of {s.lines}</Td>
                  <Td className="text-right tabular">{s.variances}</Td>
                  <Td>{s.status === "posted" && s.variances > 0 ? <DocLink docNo={s.docNo} /> : <span className="text-muted-foreground">nothing posted</span>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
