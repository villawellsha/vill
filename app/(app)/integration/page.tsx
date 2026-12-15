import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { requireFullOwnerPage } from "@/lib/auth";
import { formatDateTime } from "@/lib/dates";
import { suite } from "@/lib/suite-app";
import { retryFailedAction, sendTestAction } from "./actions";

export const metadata = { title: "Integration" };

const APP_NAMES: Record<string, string> = { site: "Website", hr: "HR system", shop: "Online shop", book: "Booking system", stock: "Supplies and inventory", kpi: "Owner's dashboard" };
const name = (app: string) => APP_NAMES[app] ?? app;

/** SPEC-07 4.4: how the links to the other systems are doing. Owner only. */
export default async function IntegrationPage() {
  await requireFullOwnerPage();
  // Asks each neighbour's health first (3 seconds at most each, side by side). With no neighbour set, asks nobody.
  const status = await suite.status({ check: true });
  if (status.neighbours.length > 0) suite.drainLater();
  const failedRows = status.sent.filter((event) => event.status === "failed");

  return (
    <>
      <PageHeader title="Integration" description="The links between this system and the villa's other systems: who answers, what is waiting, and what was sent and received." />

      {status.problems.length > 0 && (
        <div role="alert" className="mb-4 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900" data-testid="suite-problems">
          <p className="font-semibold">{status.enabled ? "Settings to check" : "The links are switched off"}</p>
          <ul className="mt-1 list-disc pl-5">
            {status.problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3">
        <div className="rounded-lg border border-border bg-card p-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Waiting to be sent</p>
          <p className="mt-1 text-2xl font-semibold tabular" data-testid="suite-pending">{status.pending}</p>
        </div>
        <div className={`rounded-lg border p-4 ${status.failed > 0 ? "border-red-400 bg-red-50" : "border-border bg-card"}`}>
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Failed</p>
          <p className={`mt-1 text-2xl font-semibold tabular ${status.failed > 0 ? "text-red-900" : ""}`} data-testid="suite-failed">{status.failed}</p>
        </div>
      </div>

      {status.failed > 0 && (
        <Card className="mb-4 border-red-400">
          <CardHeader>
            <CardTitle className="text-red-900">Could not be delivered</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <ul className="space-y-2">
              {failedRows.map((event) => (
                <li key={event.id} className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-red-900">
                  <span className="font-medium">{event.type}</span> to {name(event.target)}, {formatDateTime(event.created_at)}.{" "}
                  {event.last_error ?? "No reason was given."}
                </li>
              ))}
            </ul>
            <ActionForm action={retryFailedAction}>
              <SubmitButton pendingText="Retrying…">Retry now</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      )}

      <Card className="mb-4">
        <CardHeader>
          <CardTitle>The other systems</CardTitle>
        </CardHeader>
        {status.neighbours.length === 0 ? (
          <EmptyState title="No other system is linked">
            No <code>SUITE_URL_*</code> address is set on the server, so this system works on its own: nothing is sent and nothing is asked.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-border">
            {status.neighbours.map((neighbour) => (
              <li key={neighbour.app} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm">
                <div className="min-w-0 flex-1 basis-56">
                  <p className="font-medium">{name(neighbour.app)}</p>
                  <p className="break-all text-xs text-muted-foreground">{neighbour.url}</p>
                </div>
                <div className="min-w-0 flex-1 basis-56">
                  {neighbour.lastCheck === null ? (
                    <Badge tone="grey">Not checked yet</Badge>
                  ) : neighbour.lastCheck.ok ? (
                    <Badge tone="green">Answered</Badge>
                  ) : (
                    <Badge tone="amber">Did not answer</Badge>
                  )}
                  {neighbour.lastCheck && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {neighbour.lastCheck.detail} Checked {formatDateTime(neighbour.lastCheck.at)}.
                    </p>
                  )}
                  {neighbour.lastCheck?.clockWarning && (
                    <p className="mt-1 text-xs font-medium text-amber-900">
                      Its clock differs from this one by {Math.round((neighbour.lastCheck.skewSeconds ?? 0) / 60)} minutes. Past 5 minutes, requests are refused.
                    </p>
                  )}
                </div>
                <ActionForm action={sendTestAction} className="shrink-0" messageClassName="max-w-xs">
                  <input type="hidden" name="target" value={neighbour.app} />
                  <SubmitButton size="sm" variant="outline" pendingText="Sending…">Send test</SubmitButton>
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Sent</CardTitle>
            <span className="text-sm text-muted-foreground">Last {status.sent.length}, newest first</span>
          </CardHeader>
          {status.sent.length === 0 ? (
            <EmptyState title="Nothing has been sent yet" />
          ) : (
            <Table>
              <thead>
                <tr><Th>When</Th><Th>To</Th><Th>What</Th><Th>Result</Th></tr>
              </thead>
              <tbody>
                {status.sent.map((event) => (
                  <tr key={event.id}>
                    <Td className="whitespace-nowrap tabular">{formatDateTime(event.created_at)}</Td>
                    <Td className="whitespace-nowrap">{name(event.target)}</Td>
                    <Td className="whitespace-nowrap">{event.type}</Td>
                    <Td className="min-w-32">
                      {event.status === "sent" ? <Badge tone="green">Delivered</Badge> : event.status === "failed" ? <Badge tone="red">Failed</Badge> : <Badge tone="amber">Waiting</Badge>}
                      {event.status !== "sent" && event.last_error && <span className="mt-1 block text-xs text-muted-foreground">{event.last_error}</span>}
                      {event.status === "pending" && event.attempts > 0 && <span className="block text-xs text-muted-foreground">Tried {event.attempts} time{event.attempts === 1 ? "" : "s"}; next try {formatDateTime(event.next_try_at)}.</span>}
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
            <span className="text-sm text-muted-foreground">Last {status.received.length}, newest first</span>
          </CardHeader>
          {status.received.length === 0 ? (
            <EmptyState title="Nothing has been received yet" />
          ) : (
            <Table>
              <thead>
                <tr><Th>When</Th><Th>From</Th><Th>What</Th><Th>Result</Th></tr>
              </thead>
              <tbody>
                {status.received.map((event) => (
                  <tr key={event.event_id}>
                    <Td className="whitespace-nowrap tabular">{formatDateTime(event.received_at)}</Td>
                    <Td className="whitespace-nowrap">{name(event.source)}</Td>
                    <Td className="whitespace-nowrap">{event.type}</Td>
                    <Td className="min-w-32">{event.result === "ok" ? <Badge tone="green">Handled</Badge> : <><Badge tone="red">Refused</Badge><span className="mt-1 block text-xs text-muted-foreground">{event.result.replace(/^rejected: /, "")}</span></>}</Td>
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
