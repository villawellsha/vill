"use client";

import Link from "next/link";
import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/forms/form-kit";
import { Field, inputClass } from "@/components/ui";
import { emptyFormState, type FormState } from "@/lib/auth/form-state";

export type FormField = {
  name: string;
  label: string;
  kind: "text" | "textarea" | "select" | "date" | "time" | "number" | "email" | "tel" | "money";
  optional?: boolean;
  hint?: string;
  options?: readonly { value: string; label: string }[];
  /** For a select that may be left empty. */
  emptyLabel?: string;
  wide?: boolean;
  maxLength?: number;
  min?: string;
  autoComplete?: string;
};

/**
 * One form for the small forms of leads, bookings and leases. The server
 * action checks everything; this draws the fields, shows the result next to
 * them, and keeps what was typed when the action refuses (SPEC §6.7).
 */
export function FieldsForm({
  action,
  fields,
  values = {},
  hidden = {},
  submitLabel,
  pendingLabel = "Saving…",
  idPrefix,
  consent = false,
  kind = "primary",
  doneMessageOnly = false,
  checks,
  children,
}: {
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  fields: readonly FormField[];
  values?: Record<string, string>;
  hidden?: Record<string, string>;
  submitLabel: string;
  pendingLabel?: string;
  idPrefix: string;
  /** Adds the privacy notice checkbox (SPEC §7). */
  consent?: boolean;
  kind?: "primary" | "secondary";
  /** After success, show only the message: the form is finished. */
  doneMessageOnly?: boolean;
  /** A group of tick boxes, each posted as "on". `values[name] === "on"` ticks one to begin with. */
  checks?: { legend: string; items: readonly { name: string; label: string }[] };
  children?: React.ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, emptyFormState);
  const failed = state.ok === false;
  const shown = (name: string) => (failed ? (state.values?.[name] ?? "") : (values[name] ?? ""));

  if (state.ok && doneMessageOnly) return <FormMessage state={state} />;

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      {fields.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2">
          {fields.map((field) => {
            const id = `${idPrefix}-${field.name}`;
            const value = shown(field.name);
            return (
              <div key={field.name} className={field.wide ? "sm:col-span-2" : ""}>
                <Field label={field.optional ? `${field.label} (optional)` : field.label} htmlFor={id} hint={field.hint} error={state.errors?.[field.name]}>
                  {field.kind === "select" ? (
                    <select id={id} name={field.name} defaultValue={value} key={value} className={inputClass}>
                      {field.emptyLabel !== undefined ? <option value="">{field.emptyLabel}</option> : null}
                      {field.options?.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  ) : field.kind === "textarea" ? (
                    <textarea id={id} name={field.name} rows={4} defaultValue={value} key={value} maxLength={field.maxLength} className={`${inputClass} py-2`} />
                  ) : (
                    <input
                      id={id}
                      name={field.name}
                      type={field.kind === "money" || field.kind === "number" ? "text" : field.kind}
                      inputMode={field.kind === "number" ? "numeric" : field.kind === "money" ? "decimal" : undefined}
                      defaultValue={value}
                      key={value}
                      min={field.min}
                      maxLength={field.maxLength}
                      autoComplete={field.autoComplete ?? "off"}
                      className={inputClass}
                    />
                  )}
                </Field>
              </div>
            );
          })}
        </div>
      ) : null}
      {checks ? (
        <fieldset>
          <legend className="mb-1 block text-sm font-medium">{checks.legend}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-1">
            {checks.items.map((item) => (
              <label key={item.name} className="inline-flex min-h-11 items-center gap-2 text-sm">
                <input type="checkbox" name={item.name} defaultChecked={shown(item.name) === "on"} key={shown(item.name)} className="size-5 shrink-0" />
                {item.label}
              </label>
            ))}
          </div>
          {checks.items.map((item) =>
            state.errors?.[item.name] ? (
              <p key={item.name} className="mt-1 text-sm text-danger" role="alert">
                {state.errors[item.name]}
              </p>
            ) : null,
          )}
        </fieldset>
      ) : null}
      {children}
      {consent ? (
        <div>
          {/* Left empty by people; filled by scripts that fill every field. */}
          <div className="hidden" aria-hidden="true">
            <label>
              Leave this empty
              <input name="website" tabIndex={-1} autoComplete="off" defaultValue="" />
            </label>
          </div>
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" name="consent" defaultChecked={shown("consent") === "on"} key={shown("consent")} className="mt-0.5 size-5 shrink-0" />
            <span>
              I have read the{" "}
              <Link href="/privacy" className="text-brand underline underline-offset-2" target="_blank">
                privacy notice
              </Link>{" "}
              and agree to my details being used to handle this request.
            </span>
          </label>
          {state.errors?.consent ? (
            <p className="mt-1 text-sm text-danger" role="alert">
              {state.errors.consent}
            </p>
          ) : null}
        </div>
      ) : null}
      <FormMessage state={state} />
      <SubmitButton pending={pending} pendingLabel={pendingLabel} kind={kind}>
        {submitLabel}
      </SubmitButton>
    </form>
  );
}
