"use client";

import { useActionState, useState } from "react";
import { FormMessage, SubmitButton } from "@/components/forms/form-kit";
import { emptyFormState } from "@/lib/auth/form-state";
import { formatPesos } from "@/lib/money";
import { startChargesCheckoutAction } from "@/lib/payments/actions";

export type PayCharge = { id: string; label: string; due: string; leftCentavos: number };

/**
 * Rule 28: the form sends which charges, never an amount. The total shown
 * here is for the payer's eyes; the server reads each amount again from the
 * database when it makes the order.
 */
export function PayOnlineForm({ charges }: { charges: readonly PayCharge[] }) {
  const [state, formAction, pending] = useActionState(startChargesCheckoutAction, emptyFormState);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const total = charges.filter((charge) => ticked.has(charge.id)).reduce((sum, charge) => sum + charge.leftCentavos, 0);
  const toggle = (id: string, on: boolean) =>
    setTicked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  return (
    <form action={formAction} className="space-y-3">
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">Tick what you are paying now</legend>
        {charges.map((charge) => (
          <label key={charge.id} className="flex min-h-11 items-start gap-3 py-1 text-sm">
            <input
              type="checkbox"
              name="charge"
              value={charge.id}
              checked={ticked.has(charge.id)}
              onChange={(event) => toggle(charge.id, event.target.checked)}
              className="mt-1 h-5 w-5 shrink-0"
            />
            <span className="min-w-0">
              {charge.label}
              <span className="block text-xs text-muted">
                due {charge.due} · {formatPesos(charge.leftCentavos)}
              </span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="text-sm font-medium" aria-live="polite">
        To pay now: {formatPesos(total)}
      </p>
      <p className="text-xs text-muted">
        You pay on our payment partner&apos;s page, which opens next. Your card or wallet details are typed there and never reach this site. Each ticked charge is paid in full.
      </p>
      <FormMessage state={state} />
      <SubmitButton pending={pending} pendingLabel="Opening the payment page…">
        Pay online
      </SubmitButton>
    </form>
  );
}
