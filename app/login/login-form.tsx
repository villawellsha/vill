"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { IDLE } from "@/lib/utils";
import { login } from "./actions";

export function LoginForm({ disabled }: { disabled: boolean }) {
  const [state, action, pending] = useActionState(login, IDLE);
  return (
    <form action={action} className="space-y-4">
      <Field label="Your name" htmlFor="name" hint="Shown beside everything you post.">
        <Input id="name" name="name" autoComplete="name" maxLength={40} required autoFocus disabled={disabled} className="h-12 text-base" />
      </Field>
      <Field label="Password" htmlFor="password">
        <Input id="password" name="password" type="password" autoComplete="current-password" required disabled={disabled} className="h-12 text-base" />
      </Field>
      <Button type="submit" className="h-12 w-full text-base" disabled={disabled || pending}>
        {pending ? "Checking…" : "Log in"}
      </Button>
      {state.message && !state.ok && (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
          {state.message}
        </p>
      )}
    </form>
  );
}
