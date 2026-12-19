import type { Metadata } from "next";
import { Suspense } from "react";
import { FinanceNav } from "@/components/billing/finance-nav";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDateTime } from "@/lib/dates";
import { WEBHOOK_RESULT_LABELS } from "@/lib/payments/constants";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Webhook events" };

async function Events() {
  await requireAccess("/admin/finance");
  const supabase = await createClient();
  const { data: events, error } = await supabase.from("webhook_events").select("id, provider, event_id, type, payload, received_at, processed_at, result").order("received_at", { ascending: false }).limit(200);
  if (error || !events) return <Notice tone="error">The events could not be loaded. Reload the page to try again.</Notice>;
  if (events.length === 0) return <EmptyState title="No event yet">Each message the payment gateway sends is listed here once it has passed the signature check.</EmptyState>;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
      {events.map((event) => {
        const payload = typeof event.payload === "object" && event.payload !== null && !Array.isArray(event.payload) ? event.payload : {};
        const rawType = typeof payload.raw_type === "string" ? payload.raw_type : event.type;
        return (
          <li key={event.id} className="space-y-1 px-4 py-3 text-sm">
            <p className="font-medium">{WEBHOOK_RESULT_LABELS[event.result] ?? (event.processed_at ? event.result : "Not processed")}</p>
            <p className="break-all text-xs text-muted">
              {formatManilaDateTime(event.received_at)} · {event.provider} · {rawType} · {event.event_id}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

export default function WebhooksPage() {
  return (
    <>
      <PageHeading title="Webhook events" lead="What the payment gateway told this site. Each event is counted once, however often it is delivered." />
      <FinanceNav />
      <Suspense fallback={<Loading label="Loading events…" />}>
        <Events />
      </Suspense>
    </>
  );
}
