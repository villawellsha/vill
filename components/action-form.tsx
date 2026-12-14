"use client";

import * as React from "react";
import { Button, type ButtonProps } from "@/components/ui/button";
import { cn, IDLE, type ActionResult } from "@/lib/utils";

type Action = (previous: ActionResult, data: FormData) => Promise<ActionResult>;

/**
 * A form wired to a server action. Shows the action's short success or error
 * message, and can ask for confirmation before anything that cannot be undone.
 * Submitted by hand so that a failed save keeps what was typed.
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
  confirm?: string | ((data: FormData) => string);
  resetOnSuccess?: boolean;
  className?: string;
  messageClassName?: string;
  children: React.ReactNode;
}) {
  // Plain state rather than useActionState: the action's answer is shown as
  // soon as it arrives, whatever the page refresh that follows it is doing.
  const [state, setState] = React.useState<ActionResult>(IDLE);
  const [pending, setPending] = React.useState(false);
  const ref = React.useRef<HTMLFormElement>(null);

  React.useEffect(() => {
    if (resetOnSuccess && state.ok && state.message) ref.current?.reset();
  }, [state, resetOnSuccess]);

  return (
    <form
      ref={ref}
      className={className}
      onSubmit={(event) => {
        event.preventDefault();
        const submitter = (event.nativeEvent as SubmitEvent).submitter;
        const data = new FormData(event.currentTarget, submitter);
        const question = typeof confirm === "function" ? confirm(data) : confirm;
        if (question && !window.confirm(question)) return;
        setPending(true);
        action(state, data)
          .then((result) => setState({ ...result }))
          .catch(() => setState({ ok: false, message: "The server could not be reached. Check the connection and try again." }))
          .finally(() => setPending(false));
      }}
    >
      <PendingContext.Provider value={pending}>
        <ResultContext.Provider value={state}>{children}</ResultContext.Provider>
      </PendingContext.Provider>
      <FormMessage state={state} className={messageClassName} />
    </form>
  );
}

const PendingContext = React.createContext(false);
const ResultContext = React.createContext<ActionResult>(IDLE);

export function FormMessage({ state, className }: { state: ActionResult<unknown>; className?: string }) {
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
          <span className="font-semibold">{state.ok ? "Done. " : "Not saved. "}</span>
          {state.message}
        </p>
      )}
    </div>
  );
}

export function SubmitButton({ children, pendingText = "Saving…", ...props }: ButtonProps & { pendingText?: string }) {
  const pending = React.useContext(PendingContext);
  return (
    <Button type="submit" {...props} disabled={pending || props.disabled}>
      {pending ? pendingText : children}
    </Button>
  );
}

/** A random key made when the form mounts: the server posts a key only once. */
export function useFormKey(): [string, () => void] {
  const [key, setKey] = React.useState("");
  const renew = React.useCallback(() => setKey(crypto.randomUUID()), []);
  React.useEffect(() => renew(), [renew]);
  return [key, renew];
}

/** Hidden form key for ActionForm-based posting forms. A fresh key after every answer from the server. */
export function FormKeyInput() {
  const [key, renew] = useFormKey();
  const result = React.useContext(ResultContext);
  React.useEffect(() => {
    if (result !== IDLE) renew();
  }, [result, renew]);
  return <input type="hidden" name="formKey" value={key} />;
}
