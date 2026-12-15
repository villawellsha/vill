import type { Metadata } from "next";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { requireArea } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { suite } from "@/lib/suite-app";
import { refreshLinks } from "@/lib/suite-links";
import { asOfLabel } from "@/lib/suite/cache";
import type { SuiteApp } from "@/lib/suite/types";
import { retryAction, sendTestAction } from "./actions";

export const metadata: Metadata = { title: "Integration" };

// What each neighbour is, in the owner's words.
const APP_NAME: Record<SuiteApp, string> = {
  site: "Public website",
  hr: "HR system",
  shop: "Online shop",
  book: "Booking system",
  stock: "Supplies and inventory",
  kpi: "Owner's dashboard and launcher",
};

const EVENT_NAME: Record<string, string> = {
  "order.placed": "Order placed",
  "order.cancelled": "Order cancelled",
  "stock.changed": "Stock changed in inventory",
  "suite.test": "Test",
};
const eventName = (type: string) => EVENT_NAME[type] ?? type;

/** SPEC-07 4.4: the status of this app's links to the other systems. Owner only. */
export default async function IntegrationPage() {
  await requireArea("owner");
  const rt = suite.runtime();
  // Ask inventory which items it sells here (3 seconds at most; a neighbour being down never fails this page).
  const links = await refreshLinks(await getDb(), rt);
  const status = await suite.status({ check: true });
  // Opening this page is also a delivery run for anything still waiting.
  suite.drainLater();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Integration</h1>
        <p className="text-sm text-muted-foreground">How this shop is connected to the other Villa Wellsha systems. The shop keeps working on its own when a neighbour is down; updates wait here and are sent when it is back.</p>
      </div>

      {status.problems.length > 0 && (
        <div role="status" className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-problems>
          <ul className="list-disc space-y-1 pl-5">
            {status.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent>
            <p className="text-sm text-muted-foreground">Waiting to be sent</p>
            <p className="tabular mt-1 text-3xl font-semibold" data-stat="pending">{status.pending}</p>
          </CardContent>
        </Card>
        <Card className={status.failed > 0 ? "border-red-300" : undefined}>
          <CardContent>
            <p className="text-sm text-muted-foreground">Failed</p>
            <p className={`tabular mt-1 text-3xl font-semibold ${status.failed > 0 ? "text-red-700" : ""}`} data-stat="failed">{status.failed}</p>
            <ActionForm action={retryAction} className="mt-2">
              <SubmitButton size="sm" variant={status.failed > 0 ? "default" : "outline"} pendingText="Retrying…" data-retry>
                Retry now
              </SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <p className="text-sm text-muted-foreground">Variants linked to inventory</p>
            <p className="tabular mt-1 text-3xl font-semibold" data-stat="linked">{links.on ? links.linked : "–"}</p>
            <p className={`text-xs ${links.stale ? "text-amber-800" : "text-muted-foreground"}`}>
              {!links.on
                ? "The link to inventory is off (no address is set)."
                : links.stale
                  ? `Inventory did not answer. Showing its list as of ${asOfLabel(links.asOf)}.`
                  : links.asOf
                    ? `From inventory, as of ${asOfLabel(links.asOf)}.`
                    : "Inventory has not answered yet."}
            </p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Other systems</CardTitle>
        </CardHeader>
        {status.neighbours.length === 0 ? (
          <EmptyState title="No other system is connected">
            <p>
              No <code>SUITE_URL_*</code> address is set, so this shop runs on its own: nothing is sent and nothing is asked.
            </p>
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {status.neighbours.map((n) => (
              <li key={n.app} className="grid gap-2 px-4 py-3 sm:grid-cols-[1fr_auto] sm:items-center" data-neighbour={n.app}>
                <div className="min-w-0">
                  <p className="font-medium">
                    {APP_NAME[n.app]}{" "}
                    {n.lastCheck === null ? <Badge tone="grey">Not checked</Badge> : n.lastCheck.ok ? <Badge tone="green">Answered</Badge> : <Badge tone="amber">No answer</Badge>}
                    {n.lastCheck?.clockWarning && <Badge tone="amber" className="ml-1">Clock differs by {n.lastCheck.skewSeconds} s</Badge>}
                  </p>
                  <p className="break-all text-xs text-muted-foreground">{n.url}</p>
                  {n.lastCheck && (
                    <p className={`text-xs ${n.lastCheck.ok ? "text-muted-foreground" : "text-amber-800"}`}>
                      {n.lastCheck.detail} Checked {formatDateTime(n.lastCheck.at)}.
                    </p>
                  )}
                </div>
                <ActionForm action={sendTestAction} messageClassName="sm:max-w-xs">
                  <input type="hidden" name="target" value={n.app} />
                  <SubmitButton size="sm" variant="outline" pendingText="Sending…">
                    Send test
                  </SubmitButton>
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Sent by this shop</CardTitle>
          <span className="text-xs text-muted-foreground">Last 50</span>
        </CardHeader>
        {status.sent.length === 0 ? (
          <EmptyState title="Nothing sent yet">
            <p>An order or a cancellation for an item kept in inventory appears here.</p>
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>What</Th>
                <Th>To</Th>
                <Th>When</Th>
                <Th>Result</Th>
              </tr>
            </thead>
            <tbody>
              {status.sent.map((e) => (
                <tr key={e.id} data-sent={e.status}>
                  <Td>{eventName(e.type)}</Td>
                  <Td>{APP_NAME[e.target as SuiteApp] ?? e.target}</Td>
                  <Td className="whitespace-nowrap">{formatDateTime(e.created_at)}</Td>
                  <Td>
                    {e.status === "sent" ? <Badge tone="green">Delivered</Badge> : e.status === "failed" ? <Badge tone="red">Failed</Badge> : <Badge tone="amber">Waiting</Badge>}
                    {e.status !== "sent" && e.last_error && <span className={`ml-2 text-xs ${e.status === "failed" ? "text-red-800" : "text-amber-800"}`}>{e.last_error}</span>}
                    {e.status === "pending" && e.attempts > 0 && <span className="ml-2 text-xs text-muted-foreground">Next try {formatDateTime(e.next_try_at)}.</span>}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Received by this shop</CardTitle>
          <span className="text-xs text-muted-foreground">Last 50</span>
        </CardHeader>
        {status.received.length === 0 ? (
          <EmptyState title="Nothing received yet">
            <p>A delivery, adjustment or count of a linked item in inventory appears here.</p>
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>What</Th>
                <Th>From</Th>
                <Th>When</Th>
                <Th>Result</Th>
              </tr>
            </thead>
            <tbody>
              {status.received.map((e) => (
                <tr key={e.event_id}>
                  <Td>{eventName(e.type)}</Td>
                  <Td>{APP_NAME[e.source as SuiteApp] ?? e.source}</Td>
                  <Td className="whitespace-nowrap">{formatDateTime(e.received_at)}</Td>
                  <Td>{e.result === "ok" ? <Badge tone="green">Handled</Badge> : <><Badge tone="red">Refused</Badge><span className="ml-2 text-xs text-red-800">{e.result.replace(/^rejected: /, "")}</span></>}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
