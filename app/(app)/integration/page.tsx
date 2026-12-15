import type { Metadata } from "next";
import Link from "next/link";
import { Panel } from "@/components/dash/bits";
import { PageHeader } from "@/components/page-header";
import { Table, Td, Th } from "@/components/ui/table";
import { requireOwnerPage } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { weekRangeLabel } from "@/lib/kpi/weeks";
import { lastCompletedWeek, linkedSources, pullsForWeek, SOURCE_LABEL } from "@/lib/pull";
import { suite } from "@/lib/suite-app";
import { cn } from "@/lib/utils";
import { RetryButton, SendTestButton } from "./buttons";

export const metadata: Metadata = { title: "Integration" };
export const dynamic = "force-dynamic";

const APP_NAME: Record<string, string> = { site: "Website", hr: "HR", shop: "Shop", book: "Bookings", stock: "Supplies", kpi: "Dashboard" };

/** "Tue 15 Dec, 10:42 AM" in Manila. */
function when(iso: string | null): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(date);
}

const STATUS_STYLE = { sent: "text-good", pending: "text-warn", failed: "text-bad" } as const;

export default async function IntegrationPage() {
  await requireOwnerPage();
  // Asks each neighbour's health first (3 seconds at most each, side by side).
  const status = await suite.status({ check: true });
  // Opening this page is also a delivery run for anything still queued.
  suite.drainLater();
  const week = lastCompletedWeek();
  const pulls = await pullsForWeek(await getDb(), week);
  const linked = linkedSources(suite.runtime().config);

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader
        eyebrow="Suite links"
        title="Integration"
        description="How this dashboard talks to the other Villa Wellsha systems. Every link is optional: when another system is down the dashboard keeps working and catches up later."
      />

      {status.problems.length > 0 && (
        <ul className="space-y-1.5" aria-label="Settings to fix">
          {status.problems.map((problem) => (
            <li key={problem} className="flex items-start gap-2 rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-sm">
              <span aria-hidden className="text-warn">
                ◌
              </span>
              {problem}
            </li>
          ))}
        </ul>
      )}

      {status.failed > 0 && (
        <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-bad/50 bg-bad-soft px-4 py-3 shadow-[inset_3px_0_0_var(--bad)]">
          <p className="text-sm font-semibold">
            <span aria-hidden className="mr-1.5 text-bad">
              ▲
            </span>
            {status.failed} {status.failed === 1 ? "event" : "events"} could not be delivered. The reason is in the list below.
          </p>
          <RetryButton />
        </div>
      )}

      <Panel title="Other systems" aside={<span className="text-xs text-muted-foreground">{status.pending} waiting · {status.failed} failed</span>}>
        {status.neighbours.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No other system has an address set (<code>SUITE_URL_*</code>), so every link is off and this dashboard stands alone. Nothing is sent or asked.
          </p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>System</Th>
                <Th>Address</Th>
                <Th>Last check</Th>
                <Th>Test</Th>
              </tr>
            </thead>
            <tbody>
              {status.neighbours.map((n) => (
                <tr key={n.app}>
                  <Td className="whitespace-nowrap font-medium">{APP_NAME[n.app] ?? n.app}</Td>
                  <Td className="break-all text-xs text-muted-foreground">{n.url}</Td>
                  <Td className="min-w-56">
                    {!n.lastCheck ? (
                      <span className="text-muted-foreground">Not checked yet</span>
                    ) : (
                      <>
                        <span className={n.lastCheck.ok ? "text-good" : "text-warn"}>{n.lastCheck.ok ? "✓ " : "◌ "}</span>
                        {n.lastCheck.detail} <span className="text-xs text-faint">{when(n.lastCheck.at)}</span>
                        {n.lastCheck.clockWarning && (
                          <span className="mt-0.5 block text-xs text-warn">
                            Its clock differs from this one by {n.lastCheck.skewSeconds} seconds. Past 5 minutes, requests are refused.
                          </span>
                        )}
                      </>
                    )}
                  </Td>
                  <Td>
                    <SendTestButton target={n.app} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>

      <Panel
        title={`Weekly figures · ${weekRangeLabel(week)}`}
        aside={
          <Link href={`/entry?week=${week}`} className="text-xs text-primary underline underline-offset-4 hover:no-underline">
            Open that week
          </Link>
        }
      >
        {linked.length === 0 ? (
          <p className="text-sm text-muted-foreground">No source system is linked, so every figure is typed by hand.</p>
        ) : (
          <ul className="space-y-1.5 text-sm">
            {linked.map((app) => {
              const pull = pulls.find((p) => p.app === app);
              return (
                <li key={app} className="flex flex-wrap items-baseline gap-x-2">
                  <span className={cn("font-medium first-letter:uppercase", !pull ? "text-muted-foreground" : pull.status === "ok" ? "text-good" : "text-warn")}>
                    {!pull ? "–" : pull.status === "ok" ? "✓" : "◌"} {SOURCE_LABEL[app]}
                  </span>
                  <span className="text-muted-foreground">
                    {!pull ? "not fetched yet for this week" : pull.status === "ok" ? `fetched ${when(pull.fetched_at)}` : `${pull.reason ?? "did not answer"} (tried ${when(pull.fetched_at)})`}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Panel>

      <Panel title="Sent (last 50)">
        {status.sent.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing sent yet. This dashboard only sends test events; it fetches its figures instead.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>When</Th>
                <Th>To</Th>
                <Th>Type</Th>
                <Th>Result</Th>
              </tr>
            </thead>
            <tbody>
              {status.sent.map((e) => (
                <tr key={e.id}>
                  <Td className="whitespace-nowrap text-xs">{when(e.created_at)}</Td>
                  <Td>{APP_NAME[e.target] ?? e.target}</Td>
                  <Td className="num text-xs">{e.type}</Td>
                  <Td>
                    <span className={cn("font-medium", STATUS_STYLE[e.status])}>{e.status === "sent" ? "✓ sent" : e.status === "pending" ? "◌ waiting" : "✕ failed"}</span>
                    {e.status !== "sent" && e.last_error && <span className="block text-xs text-muted-foreground">{e.last_error}</span>}
                    {e.status === "pending" && e.attempts > 0 && <span className="block text-xs text-faint">next try {when(e.next_try_at)}</span>}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>

      <Panel title="Received (last 50)">
        {status.received.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing received yet.</p>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>When</Th>
                <Th>From</Th>
                <Th>Type</Th>
                <Th>Result</Th>
              </tr>
            </thead>
            <tbody>
              {status.received.map((e) => (
                <tr key={e.event_id}>
                  <Td className="whitespace-nowrap text-xs">{when(e.received_at)}</Td>
                  <Td>{APP_NAME[e.source] ?? e.source}</Td>
                  <Td className="num text-xs">{e.type}</Td>
                  <Td className={e.result === "ok" ? "text-good" : "text-bad"}>{e.result}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Panel>
    </div>
  );
}
