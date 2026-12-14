"use client";

import { Input, Textarea } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { useFormState } from "./form";

/**
 * Inputs for row-based lists (FAQs, stats, gallery): many rows share one field
 * name, so each is labelled with aria-label and keeps its typed value by row index.
 */
export function RowInput({
  name, index, label, defaultValue = "", multiline, className, placeholder,
}: {
  name: string;
  index: number;
  label: string;
  defaultValue?: string;
  multiline?: boolean;
  className?: string;
  placeholder?: string;
}) {
  const state = useFormState();
  const value = (!state.ok && state.values?.[name]?.[index]) || defaultValue;
  return multiline ? (
    <Textarea name={name} aria-label={label} defaultValue={value} placeholder={placeholder} className={cn("min-h-20", className)} />
  ) : (
    <Input name={name} aria-label={label} defaultValue={value} placeholder={placeholder} className={className} />
  );
}

/** Checkbox whose value is the row index (so unchecked rows are simply absent). */
export function RowCheckbox({
  name, index, label, defaultChecked,
}: {
  name: string;
  index: number;
  label: string;
  defaultChecked?: boolean;
}) {
  const state = useFormState();
  const echoed = !state.ok && state.values ? (state.values[name] ?? []).includes(String(index)) : undefined;
  const checked = echoed ?? Boolean(defaultChecked);
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm whitespace-nowrap">
      <input key={String(checked)} type="checkbox" name={name} value={index} defaultChecked={checked} className="size-5 accent-[var(--accent)]" />
      {label}
    </label>
  );
}
