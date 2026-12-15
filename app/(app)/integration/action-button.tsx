"use client";

import * as React from "react";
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
  // Plain state rather than useActionState: the answer is shown as soon as it
  // arrives, whatever the page refresh that follows the action is doing (the
  // refresh asks every neighbour again, which can take a few seconds).
  const [state, setState] = React.useState<ActionResult>(IDLE);
  const [pending, setPending] = React.useState(false);
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        if (pending) return;
        setPending(true);
        action(state, new FormData(event.currentTarget))
          .then((result) => setState({ ...result }))
          .catch(() => setState({ ok: false, message: "The server could not be reached. Check the connection and try again." }))
          .finally(() => setPending(false));
      }}
    >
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
