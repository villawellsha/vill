import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { requireSession } from "@/lib/auth";
import { formatTimestamp } from "@/lib/dates";
import { suite } from "@/lib/suite-app";
import type { SuiteApp } from "@/lib/suite/types";
import { ActionButton } from "./action-button";
import { retryAction, sendTestAction } from "./actions";

export const metadata = { title: "Integration" };

const APP_NAMES: Record<SuiteApp, string> = {
  site: "Website",
  hr: "HR system",
  shop: "Online shop",
  book: "Booking system",
  stock: "Supplies and inventory",
  kpi: "Dashboard and launcher",
};
const appName = (app: string) => APP_NAMES[app as SuiteApp] ?? app;

export default async function IntegrationPage() {
  // Owner only: the admin password or the suite Owner role. The layout checks too.
  await requireSession();
  // Asks each neighbour that has an address (3 seconds at most each); with none set, no request is made.
  const status = await suite.status({ check: true });
  suite.drainLater();

  return (
    <>
      <PageHeader title="Integration" description="Links between this HR system and the other Villa Wellsha apps." />

      {status.failed > 0 && (
        <div role="alert" className="mb-4 rounded-md border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-900">
          <p className="mb-2 font-semibold">
            {status.failed === 1 ? "1 message could not be delivered." : `${status.failed} messages could not be delivered.`} The reason is in the &ldquo;Sent&rdquo; table below.
          </p>
          <ActionButton action={retryAction} label="Retry now" pendingLabel="Retrying…" variant="destructive" />
        </div>
      )}

      {status.problems.length > 0 && (
        <div role="status" className="mb-4 rounded-md border border-amber-400 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <p className="font-semibold">{status.enabled ? "Some settings need attention." : "Integration is switched off on this app."}</p>
          <ul className="mt-1 list-disc pl-5">
            {status.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
        <Card>
          <CardHeader>
            <CardTitle>Neighbours</CardTitle>
            <p className="text-sm text-muted-foreground">
              Waiting to send: {status.pending} · Failed: {status.failed}
            </p>
          </CardHeader>
          {status.neighbours.length === 0 ? (
            <EmptyState title="No other app is linked.">
              This HR system is working on its own. To link an app, set its address (for example <code>SUITE_URL_KPI</code>) on the server.
            </EmptyState>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>App</Th>
                  <Th>Address</Th>
                  <Th>Last check</Th>
                  <Th>Test</Th>
                </tr>
              </thead>
              <tbody>
                {status.neighbours.map((n) => (
                  <tr key={n.app}>
                    <Td className="font-medium">{appName(n.app)}</Td>
                    <Td className="break-all text-muted-foreground">{n.url}</Td>
                    <Td>
                      {n.lastCheck === null ? (
                        <Badge tone="grey">Not checked yet</Badge>
                      ) : (
                        <div className="flex flex-col items-start gap-1">
                          <Badge tone={n.lastCheck.ok ? "green" : "amber"}>{n.lastCheck.ok ? "Answered" : "Did not answer"}</Badge>
                          <span className="text-xs text-muted-foreground">
                            {n.lastCheck.detail} Checked {formatTimestamp(n.lastCheck.at)}.
                          </span>
                          {n.lastCheck.clockWarning && (
                            <Badge tone="red">Its clock differs by {Math.round((n.lastCheck.skewSeconds ?? 0) / 60)} minutes: requests will be refused</Badge>
                          )}
                        </div>
                      )}
                    </Td>
                    <Td>
                      <ActionButton action={sendTestAction.bind(null, n.app)} label="Send test" pendingLabel="Sending…" />
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Sent</CardTitle>
            <p className="text-sm text-muted-foreground">Last 50 messages from this app</p>
          </CardHeader>
          {status.sent.length === 0 ? (
            <CardContent className="text-sm text-muted-foreground">Nothing sent yet. The HR system only answers questions from the other apps; the only message it sends is a test.</CardContent>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>To</Th>
                  <Th>Type</Th>
                  <Th>Created</Th>
                  <Th>Result</Th>
                </tr>
              </thead>
              <tbody>
                {status.sent.map((e) => (
                  <tr key={e.id}>
                    <Td>{appName(e.target)}</Td>
                    <Td>{e.type}</Td>
                    <Td className="whitespace-nowrap">{formatTimestamp(e.created_at)}</Td>
                    <Td>
                      <div className="flex flex-col items-start gap-1">
                        {e.status === "sent" && <Badge tone="green">Sent {formatTimestamp(e.sent_at)}</Badge>}
                        {e.status === "pending" && <Badge tone="amber">Waiting{e.attempts > 0 ? `, tried ${e.attempts} time${e.attempts === 1 ? "" : "s"}` : ""}</Badge>}
                        {e.status === "failed" && <Badge tone="red">Failed</Badge>}
                        {e.status !== "sent" && e.last_error && <span className="text-xs text-muted-foreground">{e.last_error}</span>}
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Received</CardTitle>
            <p className="text-sm text-muted-foreground">Last 50 messages to this app</p>
          </CardHeader>
          {status.received.length === 0 ? (
            <CardContent className="text-sm text-muted-foreground">Nothing received yet.</CardContent>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>From</Th>
                  <Th>Type</Th>
                  <Th>Received</Th>
                  <Th>Result</Th>
                </tr>
              </thead>
              <tbody>
                {status.received.map((e) => (
                  <tr key={e.event_id}>
                    <Td>{appName(e.source)}</Td>
                    <Td>{e.type}</Td>
                    <Td className="whitespace-nowrap">{formatTimestamp(e.received_at)}</Td>
                    <Td>{e.result === "ok" ? <Badge tone="green">Handled</Badge> : <Badge tone="red">{e.result}</Badge>}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
