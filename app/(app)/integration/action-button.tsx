"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { cn, IDLE, type ActionResult } from "@/lib/utils";

/** One button wired to a server action, with the action's answer shown next to it in plain words. */
export function ActionButton({
  action,
  label,
  pendingLabel,
  variant = "outline",
}: {
  action: (previous: ActionResult, data: FormData) => Promise<ActionResult>;
  label: string;
  pendingLabel: string;
  variant?: "outline" | "destructive";
}) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  return (
    <form action={formAction} className="flex flex-wrap items-center gap-2">
      <Button type="submit" size="sm" variant={variant} disabled={pending}>
        {pending ? pendingLabel : label}
      </Button>
      <span aria-live="polite" className="text-sm">
        {state.message && (
          <span role={state.ok ? "status" : "alert"} className={cn(state.ok ? "text-green-800" : "text-red-800")}>
            {state.message}
          </span>
        )}
      </span>
    </form>
  );
}
