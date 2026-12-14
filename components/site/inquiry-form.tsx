"use client";

import { startTransition, useActionState, useState } from "react";
import { submitInquiry, type InquiryState } from "@/app/actions/inquiry";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { MOBILE_ERROR, normalizeMobile } from "@/lib/validation";
import { OCCASIONS, type InquiryType } from "@/lib/types";

const COPY: Record<InquiryType, { submit: string; thanksTitle: string; thanksBody: string; messageLabel: string }> = {
  message: {
    submit: "Send message",
    thanksTitle: "Message received",
    thanksBody: "Thank you. We will reply to your mobile number, usually the same day.",
    messageLabel: "Your message",
  },
  consultation: {
    submit: "Request my consultation",
    thanksTitle: "Consultation requested",
    thanksBody: "Thank you. We will text or call you to confirm the day and time.",
    messageLabel: "Anything we should know?",
  },
  quote: {
    submit: "Request my quote",
    thanksTitle: "Quote requested",
    thanksBody: "Thank you. We will send your quote to your mobile number.",
    messageLabel: "Tell us about the event",
  },
};

const BUDGETS = ["Below ₱10,000", "₱10,000 – ₱20,000", "₱20,000 – ₱30,000", "₱30,000 – ₱50,000", "Above ₱50,000", "Not sure yet"];

export function InquiryForm({ type, token, minDate }: { type: InquiryType; token: string; minDate?: string }) {
  const [state, action, pending] = useActionState<InquiryState, FormData>(submitInquiry, { status: "idle" });
  const [local, setLocal] = useState<Record<string, string>>({});
  const copy = COPY[type];
  const serverErrors = state.status === "error" ? (state.errors ?? {}) : {};
  const err = (name: string) => local[name] || serverErrors[name];
  const id = (name: string) => `${type}-${name}`;

  function check(name: string, value: string) {
    let message = "";
    if (name === "name" && value.trim().length < 2) message = "Please enter your name.";
    if (name === "mobile" && !normalizeMobile(value)) message = MOBILE_ERROR;
    if (name === "email" && value.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) message = "Enter a valid email, or leave it blank.";
    setLocal((prev) => ({ ...prev, [name]: message }));
    return !message;
  }

  if (state.status === "ok") {
    return (
      <div role="status" aria-live="polite" className="py-6 text-center">
        <p className="font-display text-3xl font-semibold">{copy.thanksTitle}</p>
        <p className="mt-3 text-lg text-muted-foreground">{copy.thanksBody}</p>
      </div>
    );
  }

  return (
    <form
      action={action}
      noValidate
      onSubmit={(e) => {
        const f = new FormData(e.currentTarget);
        const ok = [check("name", String(f.get("name") ?? "")), check("mobile", String(f.get("mobile") ?? "")), check("email", String(f.get("email") ?? ""))].every(Boolean);
        // Submit by hand so a server-side error does not wipe what was typed.
        e.preventDefault();
        if (!ok) {
          const form = e.currentTarget;
          requestAnimationFrame(() => form.querySelector<HTMLElement>("[aria-invalid=true]")?.focus());
          return;
        }
        startTransition(() => action(f));
      }}
      className="space-y-4"
    >
      <input type="hidden" name="type" value={type} />
      <input type="hidden" name="form_token" value={token} />
      {/* Honeypot: hidden from people and assistive tech; bots fill it in. */}
      <div aria-hidden="true" className="absolute left-[-9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input type="text" name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      <Field id={id("name")} label="Name" error={err("name")}>
        {(p) => <Input {...p} name="name" autoComplete="name" required onBlur={(e) => check("name", e.target.value)} />}
      </Field>
      <Field id={id("mobile")} label="Mobile number" hint="Format: 09XXXXXXXXX or +639XXXXXXXXX" error={err("mobile")}>
        {(p) => <Input {...p} name="mobile" type="tel" inputMode="tel" autoComplete="tel" required onBlur={(e) => check("mobile", e.target.value)} />}
      </Field>
      <Field id={id("email")} label="Email" optional error={err("email")}>
        {(p) => <Input {...p} name="email" type="email" autoComplete="email" onBlur={(e) => check("email", e.target.value)} />}
      </Field>

      {type !== "message" ? (
        <Field id={id("occasion")} label="Occasion" optional={type === "consultation"} error={err("occasion")}>
          {(p) => (
            <Select {...p} name="occasion" defaultValue="">
              <option value="">Choose one</option>
              {OCCASIONS.map((o) => (
                <option key={o.slug} value={o.slug}>
                  {o.singular}
                </option>
              ))}
            </Select>
          )}
        </Field>
      ) : null}

      {type === "consultation" ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={id("preferred_date")} label="Preferred date" error={err("preferred_date")}>
            {(p) => <Input {...p} name="preferred_date" type="date" min={minDate} required />}
          </Field>
          <Field id={id("preferred_time")} label="Preferred time and type" error={err("preferred_time")}>
            {(p) => (
              <Select {...p} name="preferred_time" defaultValue="Visit, morning">
                <option>Visit, morning</option>
                <option>Visit, afternoon</option>
                <option>Call, morning</option>
                <option>Call, afternoon</option>
                <option>Call, evening</option>
              </Select>
            )}
          </Field>
        </div>
      ) : null}

      {type === "quote" ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field id={id("preferred_date")} label="Event date" optional error={err("preferred_date")}>
              {(p) => <Input {...p} name="preferred_date" type="date" min={minDate} />}
            </Field>
            <Field id={id("pax")} label="Guest count" error={err("pax")}>
              {(p) => <Input {...p} name="pax" type="number" inputMode="numeric" min={1} max={1000} required />}
            </Field>
          </div>
          <Field id={id("budget")} label="Budget range" error={err("budget")}>
            {(p) => (
              <Select {...p} name="budget" defaultValue="Not sure yet">
                {BUDGETS.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </Select>
            )}
          </Field>
        </>
      ) : null}

      <Field id={id("message")} label={copy.messageLabel} optional={type !== "message"} error={err("message")}>
        {(p) => <Textarea {...p} name="message" maxLength={2000} required={type === "message"} />}
      </Field>

      {state.status === "error" && state.message ? (
        <p role="alert" className="rounded-md bg-[var(--status-off-bg)] p-3 text-[var(--status-off)]">
          {state.message}
        </p>
      ) : null}

      <Button type="submit" variant="accent" size="lg" className="w-full" disabled={pending}>
        {pending ? "Sending…" : copy.submit}
      </Button>
    </form>
  );
}
