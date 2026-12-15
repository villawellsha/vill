"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { sendEnquiry, type EnquiryState } from "@/app/actions";
import {
  ENQUIRY_FIELDS,
  MESSAGE_MAX,
  validateAll,
  validateField,
  type EnquiryFields,
  type FieldErrors,
} from "@/lib/validation";
import { ChatIcon } from "./Icons";

type Props = {
  occasions: string[];
  mobileDisplay: string;
  mobileTel: string;
  messengerUrl: string;
  /** Labels for the two optional booking questions; null hides them. */
  bookingLabels?: { dateLabel: string; guestsLabel: string } | null;
};

const EMPTY: EnquiryFields = { name: "", mobile: "", occasion: "", message: "", preferred_date: "", guests: "" };
const INITIAL: EnquiryState = { status: "idle" };

export function ContactForm({ occasions, mobileDisplay, mobileTel, messengerUrl, bookingLabels = null }: Props) {
  const [state, formAction, pending] = useActionState(sendEnquiry, INITIAL);
  const [values, setValues] = useState<EnquiryFields>(EMPTY);
  // Errors found in the browser. A key set to undefined means "checked and fine",
  // which also clears an older error the server sent for that field.
  const [localErrors, setLocalErrors] = useState<FieldErrors>({});
  const formRef = useRef<HTMLFormElement>(null);
  const thanksRef = useRef<HTMLHeadingElement>(null);
  const shownAt = useRef(0);

  useEffect(() => {
    shownAt.current = Date.now();
  }, []);

  // Occasion cards link here with data-occasion to preselect the dropdown.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const link = (event.target as Element | null)?.closest?.("a[data-occasion]");
      const occasion = link?.getAttribute("data-occasion");
      if (occasion && occasions.includes(occasion)) {
        setValues((current) => ({ ...current, occasion }));
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [occasions]);

  useEffect(() => {
    if (state.status === "success") thanksRef.current?.focus();
  }, [state.status]);

  const serverErrors: FieldErrors = state.status === "invalid" ? state.errors : {};
  const errorFor = (field: keyof EnquiryFields) =>
    field in localErrors ? localErrors[field] : serverErrors[field];

  const set = (field: keyof EnquiryFields, value: string) =>
    setValues((current) => ({ ...current, [field]: value }));
  const check = (field: keyof EnquiryFields) =>
    setLocalErrors((current) => ({
      ...current,
      [field]: validateField(field, values[field], occasions),
    }));

  if (state.status === "success") {
    return (
      <div className="rounded-card border border-line bg-surface p-6 sm:p-8" role="status">
        <h3 ref={thanksRef} tabIndex={-1} className="text-2xl font-semibold tracking-tight outline-none sm:text-3xl">
          Salamat, {state.firstName}.
        </h3>
        <p className="mt-3 text-lg">
          We&rsquo;ll text or call you at {state.mobile} shortly.
        </p>
        {messengerUrl && (
          <a
            href={messengerUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn btn-primary mt-6"
          >
            <ChatIcon className="size-5" />
            Message us on Facebook for a faster reply
          </a>
        )}
      </div>
    );
  }

  const fieldProps = (field: keyof EnquiryFields) => {
    const error = errorFor(field);
    return {
      id: `enquiry-${field}`,
      name: field,
      value: values[field],
      "aria-invalid": error ? (true as const) : undefined,
      "aria-describedby": error ? `enquiry-${field}-error` : undefined,
      onBlur: () => check(field),
    };
  };

  const errorText = (field: keyof EnquiryFields) => (
    <p
      id={`enquiry-${field}-error`}
      role="alert"
      className="mt-1.5 text-base font-medium text-danger empty:hidden"
    >
      {errorFor(field)}
    </p>
  );

  return (
    <form
      ref={formRef}
      noValidate
      action={(data) => {
        data.set("started_at", String(shownAt.current));
        data.set("page", window.location.href);
        formAction(data);
      }}
      onSubmit={(event) => {
        const errors = validateAll(values, occasions);
        setLocalErrors({
          name: errors.name,
          mobile: errors.mobile,
          occasion: errors.occasion,
          preferred_date: errors.preferred_date,
          guests: errors.guests,
          message: errors.message,
        });
        const first = ENQUIRY_FIELDS.find((f) => errors[f]);
        if (first) {
          event.preventDefault();
          formRef.current?.querySelector<HTMLElement>(`#enquiry-${first}`)?.focus();
        }
      }}
      className="relative rounded-card border border-line bg-surface p-6 sm:p-8"
    >
      <div className="grid gap-5">
        <div>
          <label htmlFor="enquiry-name" className="mb-1.5 block font-semibold">
            Your name
          </label>
          <input
            {...fieldProps("name")}
            type="text"
            autoComplete="name"
            required
            maxLength={80}
            className="field"
            onChange={(event) => set("name", event.target.value)}
          />
          {errorText("name")}
        </div>

        <div>
          <label htmlFor="enquiry-mobile" className="mb-1.5 block font-semibold">
            Mobile number
          </label>
          <input
            {...fieldProps("mobile")}
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            required
            placeholder="09XX XXX XXXX"
            className="field"
            onChange={(event) => set("mobile", event.target.value)}
          />
          {errorText("mobile")}
        </div>

        <div>
          <label htmlFor="enquiry-occasion" className="mb-1.5 block font-semibold">
            Occasion <span className="font-normal text-muted">(optional)</span>
          </label>
          <select
            {...fieldProps("occasion")}
            className="field"
            onChange={(event) => set("occasion", event.target.value)}
          >
            <option value="">Choose one</option>
            {occasions.map((occasion) => (
              <option key={occasion} value={occasion}>
                {occasion}
              </option>
            ))}
          </select>
          {errorText("occasion")}
        </div>

        {bookingLabels && (
          <div className="grid gap-5 sm:grid-cols-2">
            <div>
              <label htmlFor="enquiry-preferred_date" className="mb-1.5 block font-semibold">
                {bookingLabels.dateLabel} <span className="font-normal text-muted">(optional)</span>
              </label>
              <input
                {...fieldProps("preferred_date")}
                type="date"
                className="field"
                onChange={(event) => set("preferred_date", event.target.value)}
              />
              {errorText("preferred_date")}
            </div>
            <div>
              <label htmlFor="enquiry-guests" className="mb-1.5 block font-semibold">
                {bookingLabels.guestsLabel} <span className="font-normal text-muted">(optional)</span>
              </label>
              <input
                {...fieldProps("guests")}
                type="text"
                inputMode="numeric"
                maxLength={4}
                className="field"
                onChange={(event) => set("guests", event.target.value)}
              />
              {errorText("guests")}
            </div>
          </div>
        )}

        <div>
          <div className="mb-1.5 flex items-baseline justify-between gap-3">
            <label htmlFor="enquiry-message" className="font-semibold">
              Your date and plans
            </label>
            <span className="text-sm text-muted" aria-hidden="true">
              {values.message.length}/{MESSAGE_MAX.toLocaleString("en")}
            </span>
          </div>
          <textarea
            {...fieldProps("message")}
            required
            rows={5}
            maxLength={MESSAGE_MAX}
            className="field"
            onChange={(event) => set("message", event.target.value)}
          />
          {errorText("message")}
        </div>

        {/* Honeypot: people never see or reach this field; bots fill it in. */}
        <div aria-hidden="true" className="absolute -left-[9999px] size-px overflow-hidden">
          <label htmlFor="enquiry-company-website">Leave this field empty</label>
          <input
            id="enquiry-company-website"
            name="company_website"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            defaultValue=""
          />
        </div>

        <div role="alert">
          {state.status === "error" && !pending && (
            <p className="rounded-control border border-danger/40 bg-danger/5 p-4 text-base font-medium text-ink">
              We couldn&rsquo;t send that. Please call{" "}
              <a href={mobileTel} className="link whitespace-nowrap">
                {mobileDisplay}
              </a>{" "}
              or{" "}
              {messengerUrl ? (
                <a href={messengerUrl} target="_blank" rel="noopener noreferrer" className="link">
                  message us on Facebook
                </a>
              ) : (
                "message us on Facebook"
              )}
              .
            </p>
          )}
        </div>

        <button type="submit" className="btn btn-primary w-full disabled:opacity-70 sm:w-auto sm:justify-self-start" disabled={pending}>
          {pending && (
            <span
              aria-hidden="true"
              className="size-4 animate-spin rounded-full border-2 border-on-accent/40 border-t-on-accent"
            />
          )}
          {pending ? "Sending…" : "Send enquiry"}
        </button>
      </div>
    </form>
  );
}
