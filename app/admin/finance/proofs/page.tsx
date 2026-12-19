import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FinanceNav } from "@/components/billing/finance-nav";
import { chargeLabel } from "@/components/charges-list";
import { ActionButton } from "@/components/forms/action-button";
import { FieldsForm } from "@/components/forms/fields-form";
import { Facts, Fold } from "@/components/inventory/crumbs";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { approveProofAction, rejectProofAction } from "@/lib/billing/actions";
import { PAYMENT_METHOD_LABELS, chargesOutstanding } from "@/lib/billing/constants";
import { leaseLabels } from "@/lib/billing/queries";
import { formatManilaDateTime, formatManilaDay } from "@/lib/dates";
import { formatPesos } from "@/lib/money";
import { signedUrl } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Proofs to review" };

async function Proofs() {
  await requireAccess("/admin/finance");
  const supabase = await createClient();
  const { data: proofs, error } = await supabase
    .from("payments")
    .select("id, lease_id, method, amount_centavos, paid_on, reference, proof_path, target_charge_ids, created_at")
    .eq("status", "pending_review")
    .order("created_at")
    .limit(200);
  if (error || !proofs) return <Notice tone="error">The proofs could not be loaded. Reload the page to try again.</Notice>;
  if (proofs.length === 0) return <EmptyState title="No proof is waiting">When a tenant uploads a proof of payment, it appears here for you to approve or reject.</EmptyState>;
  const leaseIds = [...new Set(proofs.map((proof) => proof.lease_id).filter((id): id is string => id !== null))];
  const [label, { data: charges }, links] = await Promise.all([
    leaseLabels(supabase, leaseIds),
    leaseIds.length > 0
      ? supabase.from("charges").select("id, lease_id, type, description, period_start, period_end, amount_centavos, paid_centavos, status").in("lease_id", leaseIds).in("status", ["unpaid", "partial"])
      : Promise.resolve({ data: [] }),
    Promise.all(proofs.map(async (proof) => [proof.id, proof.proof_path ? await signedUrl(supabase, proof.proof_path) : null] as const)),
  ]);
  const linkOf = new Map(links);

  return (
    <div className="space-y-4">
      {proofs.map((proof) => {
        const who = label(proof.lease_id);
        const open = (charges ?? []).filter((charge) => charge.lease_id === proof.lease_id);
        const owed = chargesOutstanding(open);
        const named = open.filter((charge) => proof.target_charge_ids.includes(charge.id));
        const link = linkOf.get(proof.id);
        return (
          <Card key={proof.id} className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 className="text-lg font-medium">{who.tenant}</h2>
              <p className="text-lg font-semibold tabular-nums">{formatPesos(proof.amount_centavos)}</p>
            </div>
            <Facts
              rows={[
                ["Place", who.place],
                ["Sent by", PAYMENT_METHOD_LABELS[proof.method]],
                ["Date the tenant gave", proof.paid_on ? formatManilaDay(proof.paid_on) : ""],
                ["Reference", proof.reference === "" ? "None given" : proof.reference],
                ["Uploaded", formatManilaDateTime(proof.created_at)],
                ["Owed on the lease now", formatPesos(owed)],
                ["Paying first", named.length === 0 ? "The oldest charges" : named.map((charge) => chargeLabel(charge)).join("; ")],
                [
                  "Proof",
                  link ? (
                    <a href={link} target="_blank" rel="noreferrer" className="text-brand underline underline-offset-2">
                      Open the file (the link works for 10 minutes)
                    </a>
                  ) : (
                    "The file could not be opened. Reload the page; if it still cannot be opened, reject the proof and ask for a new one."
                  ),
                ],
              ]}
            />
            {proof.amount_centavos > owed ? (
              <Notice>
                This is more than the lease owes now. If you approve it, {formatPesos(proof.amount_centavos - owed)} stays on the payment as not yet applied.
              </Notice>
            ) : null}
            <p className="text-sm text-muted">Compare the amount, date and reference with the file and with the bank or e-wallet account before approving. An approved payment cannot be undone here.</p>
            <ActionButton action={approveProofAction} hidden={{ payment_id: proof.id }} kind="primary" pendingLabel="Approving…" confirm={`Approve ${formatPesos(proof.amount_centavos)} from ${who.tenant}?`}>
              Approve
            </ActionButton>
            <Fold title="Reject this proof">
              <FieldsForm
                action={rejectProofAction}
                fields={[{ name: "reason", label: "Reason (the tenant is shown this)", kind: "textarea", maxLength: 1000, wide: true }]}
                hidden={{ payment_id: proof.id }}
                submitLabel="Reject"
                idPrefix={`reject-${proof.id}`}
                kind="secondary"
              />
            </Fold>
            {proof.lease_id ? (
              <p className="text-sm">
                <Link href={`/admin/leases/${proof.lease_id}`} className="text-brand underline underline-offset-2">
                  Open the lease
                </Link>
              </p>
            ) : null}
          </Card>
        );
      })}
    </div>
  );
}

export default function ProofsPage() {
  return (
    <>
      <PageHeading title="Proofs to review" lead="Payments tenants say they sent. Nothing is counted until you approve it." />
      <FinanceNav />
      <Suspense fallback={<Loading label="Loading proofs…" />}>
        <Proofs />
      </Suspense>
    </>
  );
}
