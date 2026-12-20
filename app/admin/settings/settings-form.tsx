"use client";

import { useActionState } from "react";
import { FormMessage, SubmitButton } from "@/components/forms/form-kit";
import { Card, Field, inputClass } from "@/components/ui";
import { emptyFormState } from "@/lib/auth/form-state";
import { saveSettingsAction } from "@/lib/settings/actions";

export type SettingField = {
  key: string;
  label: string;
  help: string;
  unit?: string;
  kind: "integer" | "percent" | "centavos" | "choice" | "text";
  choices?: readonly { value: string; label: string }[];
  multiline?: boolean;
  /** The stored value, as it should appear in the field. */
  value: string;
};

export function SettingsForm({ groups }: { groups: { title: string; fields: SettingField[] }[] }) {
  const [state, action, pending] = useActionState(saveSettingsAction, emptyFormState);
  // After a failed save keep what was typed; otherwise show what is stored.
  const shown = (field: SettingField) => (state.ok === false ? (state.values?.[field.key] ?? field.value) : field.value);

  return (
    <form action={action} className="space-y-6" noValidate>
      {groups.map((group) => (
        <Card key={group.title}>
          <h2 className="text-lg font-medium">{group.title}</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            {group.fields.map((field) => {
              const value = shown(field);
              const hint = field.unit ? `${field.help} In ${unitWord(field.unit)}.` : field.help;
              return (
                <div key={field.key} className={field.multiline ? "sm:col-span-2" : ""}>
                  <Field label={field.label} htmlFor={field.key} hint={hint} error={state.errors?.[field.key]}>
                    {field.kind === "choice" ? (
                      <select id={field.key} name={field.key} defaultValue={value} key={value} className={inputClass}>
                        {field.choices?.map((choice) => (
                          <option key={choice.value} value={choice.value}>
                            {choice.label}
                          </option>
                        ))}
                      </select>
                    ) : field.multiline ? (
                      <textarea id={field.key} name={field.key} rows={field.key === "business_privacy_notice" ? 12 : 3} defaultValue={value} key={value} className={`${inputClass} py-2`} />
                    ) : (
                      <input
                        id={field.key}
                        name={field.key}
                        defaultValue={value}
                        key={value}
                        inputMode={field.kind === "integer" ? "numeric" : field.kind === "text" ? undefined : "decimal"}
                        className={inputClass}
                      />
                    )}
                  </Field>
                </div>
              );
            })}
          </div>
        </Card>
      ))}
      <FormMessage state={state} />
      <SubmitButton pending={pending} pendingLabel="Saving…">
        Save settings
      </SubmitButton>
    </form>
  );
}

function unitWord(unit: string): string {
  if (unit === "₱") return "pesos";
  if (unit === "%") return "percent";
  return unit;
}
