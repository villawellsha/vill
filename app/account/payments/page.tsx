import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ChargesList, chargeLabel } from "@/components/charges-list";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { PAYMENT_METHOD_LABELS, PAYMENT_STATUS_LABELS, chargeBalance, chargesOutstanding, formatReceiptNumber } from "@/lib/billing/constants";
import { placeTitles } from "@/lib/bookings/queries";
import { formatManilaDateTime, formatManilaDay, manilaDate } from "@/lib/dates";
import { formatPesos } from "@/lib/money";
import { signedUrl } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";
import { onlinePayment } from "@/lib/payments/availability";
import { ORDER_STATUS_LABELS } from "@/lib/payments/constants";
import { PayOnlineForm } from "./pay-online-form";
import { ProofForm } from "./proof-form";

export const metadata: Metadata = { title: "Charges and payments" };

const NO_LEASE = (
  <EmptyState title="Nothing to pay yet">When our staff activate your lease, its charges appear here with the ways to pay them.</EmptyState>
);

async function MyPayments() {
  const viewer = await requireAccess("/account/payments");
  const supabase = await createClient();
  // Only this person's own leases, also for someone whose role could read everyone's.
  const { data: tenantId } = await supabase.rpc("my_tenant_id");
  if (!tenantId) return NO_LEASE;
  const { data: leases, error } = await supabase
    .from("leases")
    .select("id, unit_id, bed_id, status, start_date")
    .in("status", ["active", "ended"])
    .eq("tenant_id", tenantId)
    .order("start_date", { ascending: false })
    .limit(20);
  if (error || !leases) return <Notice tone="error">Your charges could not be loaded. Reload the page to try again.</Notice>;
  if (leases.length === 0) return NO_LEASE;
  const ids = leases.map((lease) => lease.id);
  // SPEC §12.1: expiry is also checked whenever a checkout is opened.
  await supabase.rpc("expire_stale");
  const online = onlinePayment();
  const [title, { data: charges }, { data: payments }, { data: instructions }, { data: openOrders }] = await Promise.all([
    placeTitles(supabase, leases),
    supabase.from("charges").select("id, lease_id, type, period_start, period_end, amount_centavos, paid_centavos, due_date, status, description, void_reason").in("lease_id", ids).order("due_date").order("created_at"),
    supabase.from("payments").select("id, lease_id, method, amount_centavos, status, paid_on, reference, proof_path, rejected_reason, created_at").in("lease_id", ids).order("created_at", { ascending: false }).limit(200),
    supabase.from("settings").select("value").eq("key", "business_payment_instructions").maybeSingle(),
    supabase.from("orders").select("id, lease_id, total_centavos, status, expires_at").eq("payer_id", viewer.id).eq("purpose", "charges").eq("status", "pending").in("lease_id", ids),
  ]);
  const paymentIds = (payments ?? []).map((payment) => payment.id);
  const { data: receipts } = paymentIds.length > 0 ? await supabase.from("receipts").select("id, payment_id, number").in("payment_id", paymentIds) : { data: [] };
  const receiptOf = new Map((receipts ?? []).map((receipt) => [receipt.payment_id, receipt]));
  const proofLinks = new Map(
    await Promise.all(
      (payments ?? [])
        .filter((payment) => payment.proof_path !== null && payment.status === "pending_review")
        .map(async (payment) => [payment.id, await signedUrl(supabase, payment.proof_path as string)] as const),
    ),
  );
  const howToPay = typeof instructions?.value === "string" ? instructions.value.trim() : "";
  const today = manilaDate(new Date());

  return (
    <div className="space-y-10">
      {leases.map((lease) => {
        const mine = (charges ?? []).filter((charge) => charge.lease_id === lease.id);
        const open = mine.filter((charge) => chargeBalance(charge) > 0);
        const owed = chargesOutstanding(mine);
        const paid = (payments ?? []).filter((payment) => payment.lease_id === lease.id);
        const waiting = paid.filter((payment) => payment.status === "pending_review").reduce((sum, payment) => sum + payment.amount_centavos, 0);
        return (
          <section key={lease.id} className="space-y-5">
            <h2 className="text-lg font-medium">{title(lease)}</h2>

            <div className="space-y-2">
              <h3 className="font-medium">Charges</h3>
              <ChargesList charges={mine} />
              {waiting > 0 ? <p className="text-sm">{formatPesos(waiting)} in proofs is waiting for our staff to check. It is not counted above yet.</p> : null}
            </div>

            {owed > 0 ? (
              <Card className="space-y-4">
                <h3 className="font-medium">How to pay</h3>
                {(openOrders ?? [])
                  .filter((order) => order.lease_id === lease.id)
                  .map((order) => (
                    <Notice key={order.id}>
                      You started an online payment of {formatPesos(order.total_centavos)} that is {ORDER_STATUS_LABELS[order.status].toLowerCase()} until {formatManilaDateTime(order.expires_at)}.{" "}
                      <Link href={`/account/orders/${order.id}`} className="underline underline-offset-2">
                        Open it
                      </Link>
                    </Notice>
                  ))}
                {online.on ? (
                  <div className="space-y-2">
                    <p className="font-medium text-sm">Online</p>
                    <PayOnlineForm charges={open.map((charge) => ({ id: charge.id, label: chargeLabel(charge), due: formatManilaDay(charge.due_date), leftCentavos: chargeBalance(charge) }))} />
                  </div>
                ) : (
                  <Notice>Online payment is not available on this site. Pay by one of the ways below.</Notice>
                )}
                <div className="space-y-1 text-sm">
                  <p className="font-medium">Cash</p>
                  <p>Pay at our office. We record it and your receipt appears on this page.</p>
                </div>
                <div className="space-y-1 text-sm">
                  <p className="font-medium">Bank transfer or e-wallet</p>
                  {howToPay !== "" ? (
                    <p className="whitespace-pre-line break-words">{howToPay}</p>
                  ) : (
                    <p>Ask our office where to send it. The account details are not shown on this site yet.</p>
                  )}
                  <p>After sending, upload a photo or screenshot of the transfer below. Our staff check it, and only then is it counted as paid.</p>
                </div>
                <div className="border-t border-line pt-4">
                  <h4 className="mb-3 font-medium">Send a proof of payment</h4>
                  <ProofForm
                    leaseId={lease.id}
                    ownerId={viewer.id}
                    today={today}
                    charges={open.map((charge) => ({ id: charge.id, label: chargeLabel(charge), due: formatManilaDay(charge.due_date), left: formatPesos(chargeBalance(charge)) }))}
                  />
                </div>
              </Card>
            ) : (
              <p className="text-sm">Nothing is owed on this lease.</p>
            )}

            <div className="space-y-2">
              <h3 className="font-medium">Payments and receipts</h3>
              {paid.length === 0 ? (
                <p className="text-sm text-muted">No payment has been recorded yet.</p>
              ) : (
                <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
                  {paid.map((payment) => {
                    const receipt = receiptOf.get(payment.id);
                    const proof = proofLinks.get(payment.id);
                    return (
                      <li key={payment.id} className="space-y-1 px-4 py-3 text-sm">
                        <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                          <p className="font-medium">
                            {PAYMENT_METHOD_LABELS[payment.method]} · {PAYMENT_STATUS_LABELS[payment.status]}
                          </p>
                          <p className="font-medium tabular-nums">{formatPesos(payment.amount_centavos)}</p>
                        </div>
                        <p className="text-xs text-muted">
                          {payment.paid_on ? `Paid ${formatManilaDay(payment.paid_on)} · ` : ""}entered {formatManilaDateTime(payment.created_at)}
                          {payment.reference !== "" ? ` · ref ${payment.reference}` : ""}
                        </p>
                        {payment.status === "rejected" ? <p>Not accepted. Reason from our staff: {payment.rejected_reason}</p> : null}
                        {payment.status === "pending_review" ? (
                          <p>
                            Our staff have not checked this yet.{" "}
                            {proof ? (
                              <a href={proof} target="_blank" rel="noreferrer" className="text-brand underline underline-offset-2">
                                Open the file you sent (the link works for 10 minutes)
                              </a>
                            ) : null}
                          </p>
                        ) : null}
                        {receipt ? (
                          <Link href={`/account/receipts/${receipt.id}`} className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
                            Receipt {formatReceiptNumber(receipt.number)}
                          </Link>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

export default function MyPaymentsPage() {
  return (
    <>
      <PageHeading title="Charges and payments" lead="What you owe, how to pay, and your receipts." />
      <Suspense fallback={<Loading />}>
        <MyPayments />
      </Suspense>
    </>
  );
}
