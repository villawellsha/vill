import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ReceiptView } from "@/components/billing/receipt-view";
import { Crumbs } from "@/components/inventory/crumbs";
import { Loading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { isUuid } from "@/lib/inventory/ids";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Receipt" };

async function Receipt({ params }: Pick<PageProps<"/account/receipts/[id]">, "params">) {
  const { id } = await params;
  await requireAccess("/account/receipts");
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  // Row Level Security answers only for a receipt of this person's own payment
  // (or any, for office staff); here it must also be their own.
  const { data: receipt } = await supabase.from("receipts").select("*").eq("id", id).maybeSingle();
  if (!receipt) notFound();
  const { data: own } = await supabase.rpc("is_own_payment", { p_payment_id: receipt.payment_id });
  if (!own) notFound();
  return (
    <div className="space-y-4">
      <Crumbs trail={[{ href: "/account/payments", label: "Charges and payments" }]} />
      <ReceiptView receipt={receipt} />
      <p className="text-xs text-muted">To keep a copy, use your browser&apos;s Print and choose &quot;Save as PDF&quot;.</p>
    </div>
  );
}

export default function ReceiptPage({ params }: PageProps<"/account/receipts/[id]">) {
  return (
    <Suspense fallback={<Loading label="Loading the receipt…" />}>
      <Receipt params={params} />
    </Suspense>
  );
}
