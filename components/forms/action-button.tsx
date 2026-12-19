"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui";
import { emptyFormState, type FormState } from "@/lib/auth/form-state";

/**
 * One button that runs one action and shows what happened next to it.
 * With `confirm`, the browser asks first.
 */
export function ActionButton({
  action,
  hidden,
  children,
  pendingLabel = "Working…",
  kind = "secondary",
  confirm,
}: {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  hidden: Record<string, string>;
  children: React.ReactNode;
  pendingLabel?: string;
  kind?: "primary" | "secondary";
  confirm?: string;
}) {
  const [state, formAction, pending] = useActionState(action, emptyFormState);
  return (
    <form
      action={formAction}
      onSubmit={(event) => {
        if (confirm && !window.confirm(confirm)) event.preventDefault();
      }}
      className="flex flex-wrap items-center gap-x-3 gap-y-1"
    >
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <Button type="submit" kind={kind} disabled={pending} aria-disabled={pending}>
        {pending ? pendingLabel : children}
      </Button>
      {state.message ? (
        <p role={state.ok ? "status" : "alert"} className={`text-sm ${state.ok ? "text-ok" : "text-danger"}`}>
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
