"use client";

import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/forms/form-kit";
import { Field, inputClass } from "@/components/ui";
import { updateProfileAction } from "@/lib/auth/actions";
import { emptyFormState } from "@/lib/auth/form-state";

export function ProfileForm({ fullName, mobile }: { fullName: string; mobile: string }) {
  const [state, action, pending] = useActionState(updateProfileAction, emptyFormState);
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <Field label="Full name" htmlFor="full_name" error={state.errors?.full_name}>
        <input id="full_name" name="full_name" autoComplete="name" required maxLength={200} defaultValue={state.values?.full_name ?? fullName} className={inputClass} />
      </Field>
      <Field label="Mobile number" htmlFor="mobile" hint="Optional. Used by the office to reach you." error={state.errors?.mobile}>
        <input id="mobile" name="mobile" type="tel" autoComplete="tel" inputMode="tel" maxLength={40} defaultValue={state.values?.mobile ?? mobile} className={inputClass} />
      </Field>
      <SubmitButton pending={pending} pendingLabel="Saving…">
        Save
      </SubmitButton>
    </form>
  );
}
