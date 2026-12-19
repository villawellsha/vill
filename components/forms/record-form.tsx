"use client";

import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/forms/form-kit";
import { Field, inputClass } from "@/components/ui";
import { emptyFormState, type FormState } from "@/lib/auth/form-state";
import { BED_FIELDS, OWNER_FIELDS, PROPERTY_FIELDS, UNIT_FIELDS, type FieldSpec } from "@/lib/inventory/forms";

const FORMS = { owner: OWNER_FIELDS, property: PROPERTY_FIELDS, unit: UNIT_FIELDS, bed: BED_FIELDS } as const;

type Option = { value: string; label: string };

/**
 * One form for every inventory record. The fields come from the same
 * description the server action parses with (lib/inventory/forms.ts).
 * After a failed save it keeps what was typed; otherwise it shows what is stored.
 */
export function RecordForm({
  form,
  action,
  values,
  hidden = {},
  extraOptions = {},
  submitLabel,
  idPrefix,
}: {
  form: keyof typeof FORMS;
  action: (previous: FormState, formData: FormData) => Promise<FormState>;
  /** What is stored, as text per field (fieldValues()). */
  values: Record<string, string>;
  hidden?: Record<string, string>;
  /** Choices that come from the database, by field name. */
  extraOptions?: Record<string, Option[]>;
  submitLabel: string;
  idPrefix: string;
}) {
  const [state, formAction, pending] = useActionState(action, emptyFormState);
  const shown = (field: FieldSpec) => (state.ok === false ? (state.values?.[field.name] ?? "") : (values[field.name] ?? ""));

  return (
    <form action={formAction} className="space-y-4" noValidate>
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <div className="grid gap-4 sm:grid-cols-2">
        {FORMS[form].map((field) => {
          const id = `${idPrefix}-${field.name}`;
          const value = shown(field);
          const error = state.errors?.[field.name];
          if (field.kind === "checkbox") {
            return (
              <div key={field.name} className="sm:col-span-2">
                <label htmlFor={id} className="flex min-h-11 items-center gap-3 text-sm font-medium">
                  <input id={id} name={field.name} type="checkbox" defaultChecked={value === "on"} key={value} className="size-5" />
                  {field.label}
                </label>
                {field.hint ? <p className="text-xs text-muted">{field.hint}</p> : null}
              </div>
            );
          }
          const choices = extraOptions[field.name] ?? field.options;
          return (
            <div key={field.name} className={field.wide ? "sm:col-span-2" : ""}>
              <Field label={field.required ? field.label : `${field.label} (optional)`} htmlFor={id} hint={field.hint} error={error}>
                {field.kind === "select" ? (
                  <select id={id} name={field.name} defaultValue={value} key={value} className={inputClass}>
                    {field.required ? null : <option value="">None</option>}
                    {choices?.map((choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choice.label}
                      </option>
                    ))}
                  </select>
                ) : field.kind === "textarea" ? (
                  <textarea id={id} name={field.name} rows={4} defaultValue={value} key={value} className={`${inputClass} py-2`} />
                ) : (
                  <input
                    id={id}
                    name={field.name}
                    defaultValue={value}
                    key={value}
                    inputMode={field.kind === "integer" ? "numeric" : field.kind === "text" ? undefined : "decimal"}
                    autoComplete="off"
                    className={inputClass}
                  />
                )}
              </Field>
            </div>
          );
        })}
      </div>
      <FormMessage state={state} />
      <SubmitButton pending={pending} pendingLabel="Saving…">
        {submitLabel}
      </SubmitButton>
    </form>
  );
}
