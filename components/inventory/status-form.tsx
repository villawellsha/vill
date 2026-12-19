"use client";

import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/forms/form-kit";
import { Field, inputClass } from "@/components/ui";
import { emptyFormState } from "@/lib/auth/form-state";
import { setStatusAction } from "@/lib/inventory/actions";
import { MANUAL_STATUSES, STATUS_LABELS } from "@/lib/inventory/constants";
import type { InventoryStatus } from "@/lib/supabase/database.types";

/** Rule 5: by hand, only Draft, Available, Maintenance or Inactive, and always with a reason. */
export function StatusForm({ kind, id, current }: { kind: "unit" | "bed"; id: string; current: InventoryStatus }) {
  const [state, action, pending] = useActionState(setStatusAction, emptyFormState);
  const choices = MANUAL_STATUSES.filter((status) => status !== current);
  const failed = state.ok === false;
  return (
    <form action={action} className="space-y-3" noValidate>
      <input type="hidden" name="kind" value={kind} />
      <input type="hidden" name="id" value={id} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="New status" htmlFor={`status-${id}`} error={state.errors?.status}>
          <select id={`status-${id}`} name="status" defaultValue={failed ? state.values?.status : choices[0]} key={`${current}-${state.values?.status ?? ""}`} className={inputClass}>
            {choices.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Reason" htmlFor={`reason-${id}`} error={state.errors?.reason} hint="Kept in the status log.">
          <input id={`reason-${id}`} name="reason" defaultValue={failed ? state.values?.reason : ""} key={failed ? "kept" : current} maxLength={500} className={inputClass} />
        </Field>
      </div>
      <FormMessage state={state} />
      <SubmitButton pending={pending} pendingLabel="Saving…" kind="secondary">
        Set status
      </SubmitButton>
    </form>
  );
}
