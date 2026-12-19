"use client";

import { FieldsForm } from "@/components/forms/fields-form";
import { PrivateFileField } from "@/components/forms/private-file-field";
import { setContractAction } from "@/lib/leases/actions";

export function ContractForm({ leaseId, tenantProfileId, hasContract }: { leaseId: string; tenantProfileId: string; hasContract: boolean }) {
  return (
    <FieldsForm action={setContractAction} fields={[]} hidden={{ id: leaseId }} submitLabel={hasContract ? "Replace contract" : "Attach contract"} idPrefix="contract" kind="secondary">
      <PrivateFileField
        name="contract_path"
        ownerId={tenantProfileId}
        folder="contracts"
        id="contract-file"
        label={hasContract ? "Replace the signed contract" : "The signed contract"}
        hint="JPG, PNG, WebP or PDF, under 8 MB. Only the tenant and office staff can open it."
      />
    </FieldsForm>
  );
}
