import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/admin-ui";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { requireAccess } from "@/lib/auth";
import { formatStamp } from "@/lib/dates";
import { suite } from "@/lib/suite-app";
import { retryNowAction, sendTestAction } from "./actions";

const APP_NAME: Record<string, string> = { site: "Website", hr: "HR", shop: "Shop", book: "Booking", stock: "Inventory", kpi: "Dashboard and launcher" };

/**
 * SPEC-07 section 4.4, Owner only: each neighbour and whether it answered,
 * what is waiting or failed, and the last 50 events each way. With every
 * SUITE_URL_* unset there are no neighbours and this page asks nobody.
 */
export default async function IntegrationPage() {
  await requireAccess("owner");
  const status = await suite.status({ check: true });
  // Loading this page is also a retry run for anything that is waiting.
  suite.drainLater();
  const standalone = status.neighbours.length === 0;

  return (
    <>
      <PageTitle title="Integration" />
      <p className="mb-5 max-w-3xl text-sm text-muted-foreground">
        How the booking system talks to the villa&apos;s other systems. The booking system keeps working on its own when another system is down:
        what it needed to send waits here and is sent later.
      </p>

      {status.problems.length > 0 && (
        <div role="alert" className="mb-5 rounded-lg border border-warn/30 bg-warn-soft px-4 py-3 text-sm text-warn">
          <p className="font-semibold">Settings to fix on the server</p>
          <ul className="mt-1 list-disc pl-5">{status.problems.map((p) => (<li key={p}>{p}</li>))}</ul>
        </div>
      )}

      {status.failed > 0 && (
        <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-bad" data-testid="failed-events">
          <p className="text-sm"><span className="font-semibold">{status.failed} {status.failed === 1 ? "event" : "events"} could not be delivered.</span> The reason is in the list below. Fix it, then retry.</p>
          <ActionForm action={retryNowAction}><SubmitButton variant="destructive" size="sm" pendingText="Retrying…">Retry now</SubmitButton></ActionForm>
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-3 [&>*]:min-w-0">
        <Card className="lg:col-span-2">
          <CardHeader><CardTitle>Other systems</CardTitle></CardHeader>
          {standalone ? (
            <EmptyState title="No other system is linked">
              The booking system is running on its own. To link it, set the SUITE_URL_ addresses and SUITE_SECRET on the server (see the README, &quot;Suite links&quot;).
            </EmptyState>
          ) : (
            <ul className="divide-y divide-border">
              {status.neighbours.map((n) => (
                <li key={n.app} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-4 py-3" data-testid={`neighbour-${n.app}`}>
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold">{APP_NAME[n.app] ?? n.app}</span>
                      {n.lastCheck === null ? <Badge tone="grey">Not checked yet</Badge> : n.lastCheck.ok ? <Badge tone="green">Answered</Badge> : <Badge tone="amber">No answer</Badge>}
                      {n.lastCheck?.clockWarning && <Badge tone="red">Clock differs by {n.lastCheck.skewSeconds} s</Badge>}
                    </p>
                    <p className="break-all text-xs text-muted-foreground">{n.url}</p>
                    {n.lastCheck && <p className="text-xs text-muted-foreground">{n.lastCheck.detail} Checked {formatStamp(n.lastCheck.at)}.</p>}
                    {n.lastCheck?.clockWarning && <p className="text-xs text-bad">The two clocks differ by more than 2 minutes. Requests are refused once the difference passes 5 minutes: correct the server&apos;s clock.</p>}
                  </div>
                  <ActionForm action={sendTestAction} messageClassName="max-w-64">
                    <input type="hidden" name="target" value={n.app} />
                    <SubmitButton variant="outline" size="sm" pendingText="Sending…">Send test</SubmitButton>
                  </ActionForm>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader><CardTitle>Waiting and failed</CardTitle></CardHeader>
          <CardContent>
            <dl className="space-y-1.5">
              <div className="flex justify-between"><dt>Waiting to be sent</dt><dd className="tabular font-semibold" data-testid="pending-count">{status.pending}</dd></div>
              <div className={`flex justify-between ${status.failed > 0 ? "text-bad" : ""}`}><dt>Failed</dt><dd className="tabular font-semibold" data-testid="failed-count">{status.failed}</dd></div>
            </dl>
            <p className="mt-3 text-xs text-muted-foreground">Waiting events are tried again after 1, 5, 15 and 60 minutes, then every 6 hours, for 7 days. Opening this page tries them again.</p>
            {status.failed === 0 && status.pending > 0 && (
              <ActionForm action={retryNowAction} className="mt-3"><SubmitButton variant="outline" size="sm" pendingText="Sending…">Try sending now</SubmitButton></ActionForm>
            )}
          </CardContent>
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader><CardTitle>Sent by the booking system (last 50)</CardTitle></CardHeader>
          {status.sent.length === 0 ? (
            <EmptyState title="Nothing sent yet">When a booking is confirmed, cancelled or completed, the inventory system is told, and it shows here.</EmptyState>
          ) : (
            <Table>
              <thead><tr><Th>Event</Th><Th>To</Th><Th>When</Th><Th>Result</Th><Th>Tries</Th></tr></thead>
              <tbody>
                {status.sent.map((e) => (
                  <tr key={e.id}>
                    <Td className="whitespace-nowrap font-medium">{e.type}</Td>
                    <Td className="whitespace-nowrap">{APP_NAME[e.target] ?? e.target}</Td>
                    <Td className="whitespace-nowrap text-xs">{formatStamp(e.created_at)}</Td>
                    <Td>
                      {e.status === "sent" ? <Badge tone="green">Delivered</Badge> : e.status === "failed" ? <Badge tone="red">Failed</Badge> : <Badge tone="amber">Waiting</Badge>}
                      {e.status !== "sent" && e.last_error && <span className={`mt-1 block max-w-md text-xs ${e.status === "failed" ? "text-bad" : "text-muted-foreground"}`}>{e.last_error}</span>}
                      {e.status === "pending" && e.attempts > 0 && <span className="block text-xs text-muted-foreground">Next try {formatStamp(e.next_try_at)}</span>}
                    </Td>
                    <Td className="tabular">{e.attempts}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card className="lg:col-span-3">
          <CardHeader><CardTitle>Received by the booking system (last 50)</CardTitle></CardHeader>
          {status.received.length === 0 ? (
            <EmptyState title="Nothing received">The booking system takes no events from the other systems, only a test sent from their own status pages.</EmptyState>
          ) : (
            <Table>
              <thead><tr><Th>Event</Th><Th>From</Th><Th>When</Th><Th>Result</Th></tr></thead>
              <tbody>
                {status.received.map((e) => (
                  <tr key={e.event_id}>
                    <Td className="whitespace-nowrap font-medium">{e.type}</Td>
                    <Td className="whitespace-nowrap">{APP_NAME[e.source] ?? e.source}</Td>
                    <Td className="whitespace-nowrap text-xs">{formatStamp(e.received_at)}</Td>
                    <Td>{e.result === "ok" ? <Badge tone="green">Handled</Badge> : <span className="text-xs text-bad">{e.result}</span>}</Td>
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
