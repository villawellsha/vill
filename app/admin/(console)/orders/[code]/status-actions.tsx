"use client";

import * as React from "react";
import { useActionState } from "react";
import { FormMessage } from "@/components/action-form";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/lib/utils";
import { changeOrderStatus } from "../actions";

/** The status buttons this order may show. One form, so its message stays after the page refreshes. */
export function StatusActions({ orderId, code, actions }: { orderId: number; code: string; actions: { action: string; label: string }[] }) {
  const [state, formAction, pending] = useActionState(changeOrderStatus, IDLE);
  const [, startTransition] = React.useTransition();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
        if (submitter?.value === "cancel" && !window.confirm(`Cancel order ${code}?\n\nThe stock for its items will be returned to the shelves. This cannot be undone.`)) return;
        const data = new FormData(event.currentTarget, submitter);
        startTransition(() => formAction(data));
      }}
    >
      <input type="hidden" name="orderId" value={orderId} />
      <div className="flex flex-wrap gap-2">
        {actions.map(({ action, label }) => (
          <Button key={action} type="submit" name="action" value={action} variant={action === "cancel" ? "destructive" : "default"} disabled={pending} data-action={action}>
            {label}
          </Button>
        ))}
      </div>
      <FormMessage state={state} />
    </form>
  );
}
