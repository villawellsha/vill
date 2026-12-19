"use client";

import { Button, Notice } from "@/components/ui";
import type { FormState } from "@/lib/auth/form-state";

export function FormMessage({ state }: { state: FormState }) {
  if (!state.message) return null;
  return <Notice tone={state.ok ? "ok" : "error"}>{state.message}</Notice>;
}

export function SubmitButton({
  pending,
  children,
  pendingLabel = "Working…",
  kind = "primary",
}: {
  pending: boolean;
  children: React.ReactNode;
  pendingLabel?: string;
  kind?: "primary" | "secondary";
}) {
  return (
    <Button type="submit" kind={kind} disabled={pending} aria-disabled={pending}>
      {pending ? pendingLabel : children}
    </Button>
  );
}
