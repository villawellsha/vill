"use client";

import { FieldsForm } from "@/components/forms/fields-form";
import { PrivateFileField } from "@/components/forms/private-file-field";
import { submitProofAction } from "@/lib/billing/actions";

export type ProofCharge = { id: string; label: string; due: string; left: string };

/** Rule 30: the tenant's proof of a payment sent outside this site. */
export function ProofForm({ leaseId, ownerId, charges, today }: { leaseId: string; ownerId: string; charges: readonly ProofCharge[]; today: string }) {
  return (
    <FieldsForm
      action={submitProofAction}
      fields={[
        { name: "amount", label: "Amount you sent (pesos)", kind: "money", hint: "The exact amount on your transfer." },
        {
          name: "method",
          label: "How you sent it",
          kind: "select",
          options: [
            { value: "bank", label: "Bank transfer" },
            { value: "ewallet", label: "E-wallet" },
          ],
        },
        { name: "paid_on", label: "Date you sent it", kind: "date" },
        { name: "reference", label: "Reference number", kind: "text", optional: true, maxLength: 100 },
      ]}
      values={{ method: "bank", paid_on: today }}
      hidden={{ lease_id: leaseId }}
      submitLabel="Send proof"
      pendingLabel="Sending…"
      idPrefix={`proof-${leaseId}`}
    >
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">What it is for (optional)</legend>
        <p className="text-xs text-muted">Tick the charges you are paying. With none ticked, the oldest charges are paid first.</p>
        {charges.map((charge) => (
          <label key={charge.id} className="flex min-h-11 items-start gap-3 py-1 text-sm">
            <input type="checkbox" name="charge" value={charge.id} className="mt-1 h-5 w-5 shrink-0" />
            <span className="min-w-0">
              {charge.label}
              <span className="block text-xs text-muted">
                due {charge.due} · {charge.left} left
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <PrivateFileField
        name="proof_path"
        ownerId={ownerId}
        folder="proofs"
        id={`proof-file-${leaseId}`}
        label="Photo or screenshot of the transfer"
        hint="JPG, PNG, WebP or PDF, under 8 MB. Only you and our office staff can open it."
      />
    </FieldsForm>
  );
}
