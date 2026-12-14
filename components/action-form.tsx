"use client";

import * as React from "react";
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn, IDLE, type ActionResult } from "@/lib/utils";

type Action = (previous: ActionResult, data: FormData) => Promise<ActionResult>;

/**
 * A form wired to a server action. Shows the action's short success or error
 * message, and can ask for confirmation before anything that cannot be undone.
 */
export function ActionForm({
  action,
  confirm,
  resetOnSuccess = false,
  className,
  messageClassName,
  children,
}: {
  action: Action;
  confirm?: string;
  resetOnSuccess?: boolean;
  className?: string;
  messageClassName?: string;
  children: React.ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, IDLE);
  const [, startTransition] = React.useTransition();
  const ref = React.useRef<HTMLFormElement>(null);

  React.useEffect(() => {
    if (resetOnSuccess && state.ok && state.message) ref.current?.reset();
  }, [state, resetOnSuccess]);

  return (
    <form
      ref={ref}
      className={className}
      onSubmit={(event) => {
        // Submitted by hand so that a failed save keeps what was typed.
        event.preventDefault();
        if (confirm && !window.confirm(confirm)) return;
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        const data = new FormData(event.currentTarget, submitter);
        startTransition(() => formAction(data));
      }}
    >
      <PendingContext.Provider value={pending}>{children}</PendingContext.Provider>
      <FormMessage state={state} className={messageClassName} />
    </form>
  );
}

const PendingContext = React.createContext(false);

export function FormMessage({ state, className }: { state: ActionResult; className?: string }) {
  return (
    <div aria-live="polite" className={cn("col-span-full", className)}>
      {state.message && (
        <p
          role={state.ok ? "status" : "alert"}
          className={cn(
            "mt-2 rounded-md border px-3 py-2 text-sm",
            state.ok ? "border-green-300 bg-green-50 text-green-900" : "border-red-300 bg-red-50 text-red-900",
          )}
        >
          <span className="font-semibold">{state.ok ? "Saved. " : "Not saved. "}</span>
          {state.message}
        </p>
      )}
      {state.warnings && state.warnings.length > 0 && (
        <ul className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          {state.warnings.map((warning) => (
            <li key={warning}>
              <span className="font-semibold">Check: </span>
              {warning}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function SubmitButton({ children, pendingText = "Saving…", ...props }: ButtonProps & { pendingText?: string }) {
  const status = useFormStatus();
  const pending = React.useContext(PendingContext) || status.pending;
  return (
    <Button type="submit" {...props} disabled={pending || props.disabled}>
      {pending ? pendingText : children}
    </Button>
  );
}
