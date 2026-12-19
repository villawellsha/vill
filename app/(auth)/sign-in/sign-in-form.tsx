"use client";

import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/forms/form-kit";
import { Field, inputClass } from "@/components/ui";
import { signInAction } from "@/lib/auth/actions";
import { emptyFormState } from "@/lib/auth/form-state";

export function SignInForm({ next }: { next: string }) {
  const [state, action, pending] = useActionState(signInAction, emptyFormState);
  return (
    <form action={action} className="space-y-4" noValidate>
      <input type="hidden" name="next" value={next} />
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
      <Field label="Password" htmlFor="password" error={state.errors?.password}>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className={inputClass}
        />
      </Field>
      <SubmitButton pending={pending} pendingLabel="Signing in…">
        Sign in
      </SubmitButton>
    </form>
  );
}
