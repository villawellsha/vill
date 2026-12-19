"use client";

import { useActionState, useState, useTransition } from "react";
import { Button } from "@/components/ui";
import { emptyFormState, type FormState } from "@/lib/auth/form-state";

type ClockAction = (previous: FormState, formData: FormData) => Promise<FormState>;

/** Asks the browser where the phone is, and gives up quietly: a location is never required to clock (rule 59). */
function locate(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (position) => resolve({ lat: position.coords.latitude, lng: position.coords.longitude }),
      () => resolve(null),
      { enableHighAccuracy: false, timeout: 8000, maximumAge: 60000 },
    );
  });
}

/**
 * The clock-in or clock-out button. The server stamps the time; nothing the
 * browser sends can change it. Only the location, when kept, comes from here.
 */
export function ClockButton({ action, label, recordLocation }: { action: ClockAction; label: string; recordLocation: boolean }) {
  const [state, formAction, pending] = useActionState(action, emptyFormState);
  const [locating, setLocating] = useState(false);
  const [, startTransition] = useTransition();
  const busy = pending || locating;

  async function press() {
    const formData = new FormData();
    if (recordLocation) {
      setLocating(true);
      const place = await locate();
      setLocating(false);
      if (place) {
        formData.set("lat", place.lat.toFixed(6));
        formData.set("lng", place.lng.toFixed(6));
      }
    }
    startTransition(() => formAction(formData));
  }

  return (
    <div className="space-y-2">
      <Button type="button" onClick={press} disabled={busy} aria-disabled={busy} className="w-full sm:w-auto">
        {locating ? "Finding your location…" : pending ? "Working…" : label}
      </Button>
      {state.message ? (
        <p role={state.ok ? "status" : "alert"} className={`text-sm ${state.ok ? "text-ok" : "text-danger"}`}>
          {state.message}
        </p>
      ) : null}
      {recordLocation ? <p className="text-sm text-muted">Your location is kept with the record when your browser allows it. You can clock without it.</p> : null}
    </div>
  );
}
