import type { FormState } from "@/lib/auth/form-state";
import { isIsoDate } from "@/lib/dates";
import { isUuid } from "@/lib/inventory/ids";

/**
 * Reads a posted form field by field. Every typed value is kept, so a form
 * that fails can be shown again as it was typed (SPEC §6.7). The database is
 * the final word; these checks give a plain message before it has to.
 */
export function formReader(formData: FormData) {
  const values: Record<string, string> = {};
  const errors: Record<string, string> = {};

  const raw = (name: string): string => {
    const posted = formData.get(name);
    const value = typeof posted === "string" ? posted : "";
    values[name] = value;
    return value;
  };

  return {
    values,
    errors,
    get ok() {
      return Object.keys(errors).length === 0;
    },
    /** What to hand back when a check failed. */
    failed(message = "Nothing was saved. Fix the marked fields and try again."): FormState {
      return { ok: false, message, errors, values };
    },
    text(name: string, options: { required?: string; max: number; multiline?: boolean }): string {
      const typed = raw(name);
      const value = options.multiline ? typed.replace(/\r\n/g, "\n").trim() : typed.trim();
      if (value === "" && options.required) errors[name] = options.required;
      else if (value.length > options.max) errors[name] = `Keep this to ${options.max.toLocaleString("en")} characters or fewer.`;
      return value;
    },
    choice<T extends string>(name: string, allowed: readonly T[], message = "Choose one of the options."): T | null {
      const value = raw(name);
      if ((allowed as readonly string[]).includes(value)) return value as T;
      errors[name] = message;
      return null;
    },
    /** An optional id from a list. Empty is null; anything that is not a uuid is an error. */
    id(name: string, options: { required?: string } = {}): string | null {
      const value = raw(name).trim();
      if (value === "") {
        if (options.required) errors[name] = options.required;
        return null;
      }
      if (!isUuid(value)) {
        errors[name] = "Choose one from the list.";
        return null;
      }
      return value;
    },
    date(name: string, options: { required?: string } = {}): string | null {
      const value = raw(name).trim();
      if (value === "") {
        if (options.required) errors[name] = options.required;
        return null;
      }
      if (!isIsoDate(value)) {
        errors[name] = "Enter a date.";
        return null;
      }
      return value;
    },
    /** "09:30" (24-hour). */
    time(name: string, required: string): string | null {
      const value = raw(name).trim();
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(value)) {
        errors[name] = required;
        return null;
      }
      return value;
    },
    integer(name: string, options: { required?: string; min: number; max: number }): number | null {
      const value = raw(name).trim();
      if (value === "") {
        if (options.required) errors[name] = options.required;
        return null;
      }
      if (!/^\d{1,9}$/.test(value)) {
        errors[name] = "Enter a whole number.";
        return null;
      }
      const number = Number(value);
      if (number < options.min || number > options.max) {
        errors[name] = `Enter a number from ${options.min} to ${options.max}.`;
        return null;
      }
      return number;
    },
    checked(name: string): boolean {
      const value = formData.get(name);
      values[name] = value === "on" ? "on" : "";
      return value === "on";
    },
  };
}

export type FormReader = ReturnType<typeof formReader>;
