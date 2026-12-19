"use client";

import Link from "next/link";
import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/forms/form-kit";
import { Field, inputClass } from "@/components/ui";
import { signUpAction } from "@/lib/auth/actions";
import { emptyFormState } from "@/lib/auth/form-state";

export function SignUpForm() {
  const [state, action, pending] = useActionState(signUpAction, emptyFormState);
  if (state.ok) {
    return (
      <div className="space-y-4">
        <FormMessage state={state} />
        <Link href="/sign-in" className="text-brand underline underline-offset-2">
          Go to sign in
        </Link>
      </div>
    );
  }
  return (
    <form action={action} className="space-y-4" noValidate>
      <FormMessage state={state} />
      <Field label="Full name" htmlFor="full_name" error={state.errors?.full_name}>
        <input
          id="full_name"
          name="full_name"
          autoComplete="name"
          required
          maxLength={200}
          defaultValue={state.values?.full_name ?? ""}
          className={inputClass}
        />
      </Field>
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
      <Field label="Password" htmlFor="password" hint="At least 8 characters." error={state.errors?.password}>
        <input
          id="password"
          name="password"
          type="password"
          autoComplete="new-password"
          required
          minLength={8}
          maxLength={72}
          className={inputClass}
        />
      </Field>
      <div>
        <label className="flex items-start gap-3 text-sm">
          <input type="checkbox" name="consent" required className="mt-0.5 size-5 shrink-0" />
          <span>
            I have read the{" "}
            <Link href="/privacy" className="text-brand underline underline-offset-2" target="_blank">
              privacy notice
            </Link>{" "}
            and agree to my details being used to handle my rental.
          </span>
        </label>
        {state.errors?.consent ? (
          <p className="mt-1 text-sm text-danger" role="alert">
            {state.errors.consent}
          </p>
        ) : null}
      </div>
      <SubmitButton pending={pending} pendingLabel="Creating your account…">
        Create account
      </SubmitButton>
    </form>
  );
}
