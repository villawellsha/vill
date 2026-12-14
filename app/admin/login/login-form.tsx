"use client";

import { useActionState } from "react";
import { SubmitButton } from "@/components/action-form";
import { Field, Input } from "@/components/ui/input";
import { IDLE } from "@/lib/utils";
import { login } from "./actions";

export function LoginForm() {
  const [state, action] = useActionState(login, IDLE);
  return (
    <form action={action} className="space-y-4">
      <Field label="Password" htmlFor="password">
        <Input id="password" name="password" type="password" autoComplete="current-password" required autoFocus className="h-11" />
      </Field>
      <SubmitButton className="h-11 w-full" pendingText="Checking…">
        Log in
      </SubmitButton>
      {state.message && !state.ok && (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
          {state.message}
        </p>
      )}
    </form>
  );
}
