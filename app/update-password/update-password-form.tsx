"use client";

import Link from "next/link";
import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/forms/form-kit";
import { Field, inputClass } from "@/components/ui";
import { updatePasswordAction } from "@/lib/auth/actions";
import { emptyFormState } from "@/lib/auth/form-state";

export function UpdatePasswordForm() {
  const [state, action, pending] = useActionState(updatePasswordAction, emptyFormState);
  if (state.ok) {
    return (
      <div className="space-y-4">
        <FormMessage state={state} />
        <Link href="/account" className="text-brand underline underline-offset-2">
          Go to your account
        </Link>
      </div>
    );
  }
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <Field label="New password" htmlFor="password" hint="At least 8 characters." error={state.errors?.password}>
        <input id="password" name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={72} className={inputClass} />
      </Field>
      <Field label="New password, again" htmlFor="confirm" error={state.errors?.confirm}>
        <input id="confirm" name="confirm" type="password" autoComplete="new-password" required className={inputClass} />
      </Field>
      <SubmitButton pending={pending} pendingLabel="Saving…">
        Change password
      </SubmitButton>
    </form>
  );
}
