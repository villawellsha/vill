"use client";

import Link from "next/link";
import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/forms/form-kit";
import { PrivateFileField } from "@/components/forms/private-file-field";
import { Field, inputClass } from "@/components/ui";
import { emptyFormState } from "@/lib/auth/form-state";
import { startBookingAction } from "@/lib/bookings/online-actions";

/**
 * The booking flow on one page (SPEC §6.1): details, review of the
 * breakdown, then payment. The fee is not typed here and is not taken from
 * this form: the server reads it, and refuses if it differs from the fee
 * shown (rule 44).
 */
export function BookForm({
  listingId,
  viewerId,
  expectedFeeCentavos,
  feeText,
  defaultMoveIn,
  usesApplication,
  policyName,
  policyLines,
  review,
}: {
  listingId: string;
  viewerId: string;
  expectedFeeCentavos: number;
  feeText: string;
  defaultMoveIn: string;
  /** The move-in date of the open application that will be used, when there is one. */
  usesApplication: string | null;
  policyName: string;
  policyLines: readonly string[];
  /** The cost breakdown, drawn on the server. */
  review: React.ReactNode;
}) {
  const [state, formAction, pending] = useActionState(startBookingAction, emptyFormState);
  const failed = state.ok === false;
  const shown = (name: string, start = "") => (failed ? (state.values?.[name] ?? "") : start);
  const error = (name: string) => state.errors?.[name];

  return (
    <form action={formAction} className="space-y-6" noValidate>
      <input type="hidden" name="listing_id" value={listingId} />
      <input type="hidden" name="expected_fee" value={String(expectedFeeCentavos)} />

      <section aria-labelledby="book-details" className="space-y-4">
        <h2 id="book-details" className="text-lg font-medium">
          1. Your details
        </h2>
        {usesApplication !== null ? (
          <>
            <input type="hidden" name="has_application" value="1" />
            <p className="text-sm">You already applied for this place, so we use that application: move-in on {usesApplication}. To change it, withdraw the application under My applications first.</p>
          </>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Move-in date you want" htmlFor="book-move-in" error={error("move_in")}>
                <input id="book-move-in" name="move_in" type="date" defaultValue={shown("move_in", defaultMoveIn)} key={shown("move_in", defaultMoveIn)} className={inputClass} />
              </Field>
              <Field label="Months you plan to stay (optional)" htmlFor="book-stay" error={error("stay_months")}>
                <input id="book-stay" name="stay_months" type="text" inputMode="numeric" defaultValue={shown("stay_months")} key={shown("stay_months")} autoComplete="off" className={inputClass} />
              </Field>
              <Field label="People who will live there" htmlFor="book-occupants" hint="Count yourself." error={error("occupants")}>
                <input id="book-occupants" name="occupants" type="text" inputMode="numeric" defaultValue={shown("occupants", "1")} key={shown("occupants", "1")} autoComplete="off" className={inputClass} />
              </Field>
              <Field label="Employer, business or school (optional)" htmlFor="book-employer" error={error("employer")}>
                <input id="book-employer" name="employer" type="text" maxLength={300} defaultValue={shown("employer")} key={shown("employer")} autoComplete="off" className={inputClass} />
              </Field>
            </div>
            <PrivateFileField
              name="id_path"
              ownerId={viewerId}
              folder="ids"
              id="book-id-file"
              label="A photo or scan of a valid ID (optional now)"
              hint="JPG, PNG, WebP or PDF, under 8 MB. Only you and our office staff can open it. You can also add it later from your account."
            />
          </>
        )}
      </section>

      <section aria-labelledby="book-review" className="space-y-3">
        <h2 id="book-review" className="text-lg font-medium">
          2. Review the cost
        </h2>
        {review}
        <div className="rounded-md border border-line p-3 text-sm">
          <p className="font-medium">If you cancel, or the hold runs out: {policyName}</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            {policyLines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <p className="mt-2 text-muted">If our staff decline your booking, all of the holding fee is returned.</p>
        </div>
      </section>

      <section aria-labelledby="book-pay" className="space-y-3">
        <h2 id="book-pay" className="text-lg font-medium">
          3. Pay the holding fee
        </h2>
        <p className="text-sm">
          You pay {feeText} now on our payment partner&apos;s page. The place is kept for you for a short time while you pay; your account shows until when. Once the payment is confirmed you get a booking code, and the place is held while our staff
          prepare your lease.
        </p>
        <div>
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" name="agree_policy" defaultChecked={shown("agree_policy") === "on"} key={shown("agree_policy")} className="mt-0.5 size-5 shrink-0" />
            <span>I have read the cancellation policy above and agree to it.</span>
          </label>
          {error("agree_policy") ? (
            <p className="mt-1 text-sm text-danger" role="alert">
              {error("agree_policy")}
            </p>
          ) : null}
        </div>
        <div>
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" name="consent" defaultChecked={shown("consent") === "on"} key={shown("consent")} className="mt-0.5 size-5 shrink-0" />
            <span>
              I have read the{" "}
              <Link href="/privacy" className="text-brand underline underline-offset-2" target="_blank">
                privacy notice
              </Link>{" "}
              and agree to my details being used to handle this booking.
            </span>
          </label>
          {error("consent") ? (
            <p className="mt-1 text-sm text-danger" role="alert">
              {error("consent")}
            </p>
          ) : null}
        </div>
        <FormMessage state={state} />
        <SubmitButton pending={pending} pendingLabel="Opening the payment page…">
          Pay {feeText} and reserve
        </SubmitButton>
      </section>
    </form>
  );
}
