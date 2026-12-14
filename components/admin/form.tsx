"use client";

import * as React from "react";
import { useActionState, useContext } from "react";
import { useFormStatus } from "react-dom";
import { Button, type ButtonProps } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input, Select, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";

/** What every admin server action returns. */
export interface FormState {
  ok?: boolean;
  message?: string;
  errors?: Record<string, string>;
  /** Submitted values, echoed back so a failed submit keeps what was typed. */
  values?: Record<string, string[]>;
}
export type FormAction = (prev: FormState, formData: FormData) => Promise<FormState>;

const Ctx = React.createContext<FormState>({});
export const useFormState = () => useContext(Ctx);

export function ActionForm({
  action,
  className,
  children,
  hidden,
}: {
  action: FormAction;
  className?: string;
  children: React.ReactNode;
  hidden?: Record<string, string | number>;
}) {
  const [state, formAction] = useActionState<FormState, FormData>(action, {});
  return (
    <Ctx.Provider value={state}>
      <form action={formAction} className={className} noValidate>
        {hidden
          ? Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={String(v)} />)
          : null}
        {children}
      </form>
    </Ctx.Provider>
  );
}

/** Result line for a form: success in green, failure as an alert. */
export function FormMessage({ className }: { className?: string }) {
  const state = useFormState();
  const fieldProblems = state.errors && Object.keys(state.errors).length > 0;
  const text = state.message ?? (fieldProblems ? "Please fix the highlighted fields." : "");
  return (
    <p
      role={state.ok ? "status" : "alert"}
      aria-live="polite"
      className={cn(
        "rounded-md p-3 text-sm",
        state.ok ? "bg-[var(--status-confirmed-bg)] text-[var(--status-confirmed)]" : "bg-[var(--status-off-bg)] text-[var(--status-off)]",
        !text && "hidden",
        className,
      )}
    >
      {text}
    </p>
  );
}

export function SubmitButton({ children, pendingText = "Saving…", ...props }: ButtonProps & { pendingText?: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" disabled={pending} {...props}>
      {pending ? pendingText : children}
    </Button>
  );
}

interface BaseProps {
  name: string;
  label: string;
  hint?: string;
  optional?: boolean;
  className?: string;
  defaultValue?: string | number | null;
  /** Unique id; defaults to the field name. Set it when a page has several forms with the same field. */
  id?: string;
}

function useField(name: string, defaultValue: BaseProps["defaultValue"]) {
  const state = useFormState();
  const echoed = state.ok ? undefined : state.values?.[name]?.[0];
  return { error: state.errors?.[name], value: echoed ?? (defaultValue == null ? "" : String(defaultValue)) };
}

export function TextField({
  name, label, hint, optional, className, defaultValue, id, ...input
}: BaseProps & Omit<React.InputHTMLAttributes<HTMLInputElement>, "name" | "defaultValue" | "id" | "className">) {
  const f = useField(name, defaultValue);
  return (
    <Field id={id ?? name} label={label} hint={hint} optional={optional} error={f.error} className={className}>
      {(p) => <Input {...p} name={name} defaultValue={f.value} {...input} />}
    </Field>
  );
}

export function TextareaField({
  name, label, hint, optional, className, defaultValue, id, ...input
}: BaseProps & Omit<React.TextareaHTMLAttributes<HTMLTextAreaElement>, "name" | "defaultValue" | "id" | "className">) {
  const f = useField(name, defaultValue);
  return (
    <Field id={id ?? name} label={label} hint={hint} optional={optional} error={f.error} className={className}>
      {(p) => <Textarea {...p} name={name} defaultValue={f.value} {...input} />}
    </Field>
  );
}

export function SelectField({
  name, label, hint, optional, className, defaultValue, id, options, ...input
}: BaseProps & { options: { value: string; label: string }[] } & Omit<
    React.SelectHTMLAttributes<HTMLSelectElement>,
    "name" | "defaultValue" | "id" | "className"
  >) {
  const f = useField(name, defaultValue);
  return (
    <Field id={id ?? name} label={label} hint={hint} optional={optional} error={f.error} className={className}>
      {(p) => (
        <Select {...p} name={name} defaultValue={f.value} key={f.value} {...input}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      )}
    </Field>
  );
}

/** A 44px-tall checkbox row. With `value`, several boxes can share one name. */
export function CheckboxField({
  name, label, value = "on", defaultChecked, id, className,
}: {
  name: string;
  label: React.ReactNode;
  value?: string;
  defaultChecked?: boolean;
  id?: string;
  className?: string;
}) {
  const state = useFormState();
  const echoed = !state.ok && state.values ? (state.values[name] ?? []).includes(value) : undefined;
  const checked = echoed ?? Boolean(defaultChecked);
  const htmlId = id ?? `${name}-${value}`;
  return (
    <label htmlFor={htmlId} className={cn("flex min-h-11 cursor-pointer items-center gap-2.5 text-sm", className)}>
      <input
        id={htmlId}
        key={String(checked)}
        type="checkbox"
        name={name}
        value={value}
        defaultChecked={checked}
        className="size-5 shrink-0 accent-[var(--accent)]"
      />
      <span>{label}</span>
    </label>
  );
}
