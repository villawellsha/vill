"use client";

import { FieldsForm } from "@/components/forms/fields-form";
import { PrivateFileField } from "@/components/forms/private-file-field";
import { attachIdAction } from "@/lib/bookings/actions";

export function AttachIdForm({ applicationId, ownerId, hasId }: { applicationId: string; ownerId: string; hasId: boolean }) {
  return (
    <FieldsForm action={attachIdAction} fields={[]} hidden={{ id: applicationId }} submitLabel={hasId ? "Replace ID" : "Attach ID"} idPrefix={`id-${applicationId}`} kind="secondary">
      <PrivateFileField
        name="id_path"
        ownerId={ownerId}
        folder="ids"
        id={`id-file-${applicationId}`}
        label={hasId ? "Replace the ID you sent" : "Add a photo or scan of a valid ID"}
        hint="JPG, PNG, WebP or PDF, under 8 MB. Only you and our office staff can open it."
      />
    </FieldsForm>
  );
}
