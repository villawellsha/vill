"use client";

import { useActionState, useTransition } from "react";
import { CopyLink } from "@/components/copy-link";
import { Button } from "@/components/ui/button";
import { IDLE } from "@/lib/utils";
import { renewLinkAction, type LinkResult } from "../../actions";

export function RenewLink({ bookingId }: { bookingId: number }) {
  const [state, action, pending] = useActionState<LinkResult, FormData>(renewLinkAction, IDLE);
  const [, start] = useTransition();
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        if (!window.confirm("Make a new guest link? The guest's old link will stop working.")) return;
        const data = new FormData(event.currentTarget);
        start(() => action(data));
      }}
    >
      <input type="hidden" name="bookingId" value={bookingId} />
      <Button type="submit" variant="outline" size="sm" disabled={pending}>{pending ? "Making…" : "Make a new guest link"}</Button>
      <div aria-live="polite">
        {state.message && (
          <div role={state.ok ? "status" : "alert"} className={`mt-3 rounded-md border px-3 py-2 text-sm ${state.ok ? "border-ok/30 bg-ok-soft" : "border-bad/30 bg-bad-soft text-bad"}`}>
            <p>{state.message}</p>
            {state.link && (
              <>
                <p className="tabular mt-2 break-all rounded bg-card px-2 py-1.5 text-xs">{state.link}</p>
                <CopyLink text={state.link} label="Copy link" className="mt-2 inline-flex h-9 items-center rounded-md border border-input bg-card px-3 text-sm font-medium" />
              </>
            )}
          </div>
        )}
      </div>
    </form>
  );
}
