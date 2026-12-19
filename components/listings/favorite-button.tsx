"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui";
import { emptyFormState } from "@/lib/auth/form-state";
import { favoriteAction } from "@/lib/listings/actions";

export function FavoriteButton({ listingId, saved, removeLabel = "Remove from saved places" }: { listingId: string; saved: boolean; removeLabel?: string }) {
  const [state, action, pending] = useActionState(favoriteAction, emptyFormState);
  return (
    <form action={action} className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <input type="hidden" name="listing_id" value={listingId} />
      <input type="hidden" name="save" value={saved ? "false" : "true"} />
      <Button type="submit" kind="secondary" disabled={pending} aria-disabled={pending}>
        {pending ? "Working…" : saved ? removeLabel : "Save this place"}
      </Button>
      {state.message ? (
        <p role={state.ok ? "status" : "alert"} className={`text-sm ${state.ok ? "text-ok" : "text-danger"}`}>
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
