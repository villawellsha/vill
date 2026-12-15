"use client";

import { useActionState, useState } from "react";
import { checkDate, type DateCheckState } from "@/app/actions";
import { longDate } from "@/lib/dates";
import { CheckIcon } from "./Icons";

export type DateCheckCopy = {
  heading: string;
  intro: string;
  label: string;
  button: string;
  checking: string;
  resultHeading: string;
  available: string;
  taken: string;
  bookDate: string;
  empty: string;
  failed: string;
  invalid: string;
  past: string;
};

const INITIAL: DateCheckState = { status: "idle" };

/**
 * "Check your date". The form posts to a server action; the server asks the
 * booking system. This component never contacts the booking system itself and
 * is given no address or secret.
 */
export function DateCheck({ copy }: { copy: DateCheckCopy }) {
  const [state, formAction, pending] = useActionState(checkDate, INITIAL);
  const [date, setDate] = useState("");
  const error = state.status === "invalid" ? (state.reason === "past" ? copy.past : copy.invalid) : "";

  return (
    <div className="mt-10 rounded-card border border-line bg-surface p-6 sm:p-8">
      <h3 className="text-2xl font-semibold tracking-tight">{copy.heading}</h3>
      {copy.intro && <p className="mt-2 text-muted">{copy.intro}</p>}
      <form action={formAction} noValidate className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="sm:w-64">
          <label htmlFor="date-check-date" className="mb-1.5 block font-semibold">
            {copy.label}
          </label>
          <input
            id="date-check-date"
            name="date"
            type="date"
            required
            value={date}
            onChange={(event) => setDate(event.target.value)}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "date-check-error" : undefined}
            className="field"
          />
        </div>
        <button type="submit" className="btn btn-primary disabled:opacity-70" disabled={pending}>
          {pending && (
            <span
              aria-hidden="true"
              className="size-4 animate-spin rounded-full border-2 border-on-accent/40 border-t-on-accent"
            />
          )}
          {pending ? copy.checking : copy.button}
        </button>
      </form>

      <div aria-live="polite">
        {!pending && error && (
          <p id="date-check-error" className="mt-3 text-base font-medium text-danger">
            {error}
          </p>
        )}

        {!pending && state.status === "unavailable" && (
          <p className="mt-5 rounded-control border border-gold/50 bg-gold/10 p-4 text-base font-medium text-ink">
            {copy.failed}
          </p>
        )}

        {!pending && state.status === "result" && (
          <div className="mt-6 border-t border-line pt-5">
            <p className="font-heading text-xl font-semibold tracking-tight">
              {copy.resultHeading.replace("{date}", longDate(state.date))}
            </p>
            {state.packages.length === 0 ? (
              <p className="mt-3 text-muted">{copy.empty}</p>
            ) : (
              <ul className="mt-3 divide-y divide-line">
                {state.packages.map((item) => (
                  <li
                    key={item.code}
                    className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6"
                  >
                    <span className="min-w-0">
                      <span className="block text-lg font-semibold break-words">{item.name}</span>
                      {item.available ? (
                        <span className="inline-flex items-center gap-1.5 font-semibold text-accent">
                          <CheckIcon className="size-5 shrink-0" />
                          {copy.available}
                        </span>
                      ) : (
                        <span className="text-muted">{copy.taken}</span>
                      )}
                    </span>
                    {item.available && item.bookUrl && (
                      <a href={item.bookUrl} className="btn btn-secondary shrink-0">
                        {copy.bookDate}
                        <span className="sr-only">: {item.name}</span>
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
