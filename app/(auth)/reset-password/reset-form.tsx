"use client";

import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/forms/form-kit";
import { Field, inputClass } from "@/components/ui";
import { requestResetAction } from "@/lib/auth/actions";
import { emptyFormState } from "@/lib/auth/form-state";

export function ResetForm() {
  const [state, action, pending] = useActionState(requestResetAction, emptyFormState);
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <Field label="Email" htmlFor="email" error={state.errors?.email}>
        <input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          defaultValue={state.values?.email ?? ""}
          className={inputClass}
        />
      </Field>
      <SubmitButton pending={pending} pendingLabel="Sending…">
        Send reset link
      </SubmitButton>
    </form>
  );
}
