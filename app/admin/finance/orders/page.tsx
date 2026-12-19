import type { Metadata } from "next";
import { Suspense } from "react";
import { FinanceNav } from "@/components/billing/finance-nav";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDateTime } from "@/lib/dates";
import { formatPesos } from "@/lib/money";
import { onlinePayment } from "@/lib/payments/availability";
import { ORDER_STATUS_LABELS } from "@/lib/payments/constants";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Online orders" };

async function Orders() {
  await requireAccess("/admin/finance");
  const supabase = await createClient();
  const online = onlinePayment();
  const { data: orders, error } = await supabase
    .from("orders")
    .select("id, payer_id, purpose, total_centavos, status, expires_at, created_at, paid_at")
    .order("created_at", { ascending: false })
    .limit(300);
  if (error || !orders) return <Notice tone="error">The orders could not be loaded. Reload the page to try again.</Notice>;
  const payerIds = [...new Set(orders.map((order) => order.payer_id))];
  const { data: people } = payerIds.length > 0 ? await supabase.from("profiles").select("id, full_name").in("id", payerIds) : { data: [] };
  const nameOf = new Map((people ?? []).map((person) => [person.id, person.full_name || "No name given"]));
  return (
    <div className="space-y-4">
      {online.on ? (
        <Notice tone="ok">Online payment is on, through {online.gateway.name}.</Notice>
      ) : (
        <Notice>Online payment is off: {online.reason} Tenants are told it is not available and are offered the offline ways only.</Notice>
      )}
      {orders.length === 0 ? (
        <EmptyState title="No online order yet">An order appears here when a tenant starts paying online.</EmptyState>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
          {orders.map((order) => (
            <li key={order.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
              <div className="min-w-0">
                <p className="font-medium">{nameOf.get(order.payer_id) ?? "No name given"}</p>
                <p className="text-xs text-muted">
                  {order.purpose === "holding_fee" ? "Holding fee" : "Charges"} · started {formatManilaDateTime(order.created_at)} · {ORDER_STATUS_LABELS[order.status]}
                  {order.status === "pending" ? ` until ${formatManilaDateTime(order.expires_at)}` : ""}
                </p>
              </div>
              <p className="font-medium tabular-nums">{formatPesos(order.total_centavos)}</p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function OrdersPage() {
  return (
    <>
      <PageHeading title="Online orders" lead="Every checkout started on the site, newest first. A paid order has its payment under Payments and receipts." />
      <FinanceNav />
      <Suspense fallback={<Loading label="Loading orders…" />}>
        <Orders />
      </Suspense>
    </>
  );
}
