// Shared by the form in the browser and the server action.

import { isRealDate, manilaToday } from "./dates";

export const MESSAGE_MAX = 1000;

export type EnquiryFields = {
  name: string;
  mobile: string;
  occasion: string;
  message: string;
  /** Optional, "YYYY-MM-DD". Asked only when the booking system is linked. */
  preferred_date: string;
  /** Optional, a whole number. Asked only when the booking system is linked. */
  guests: string;
};

export const ENQUIRY_FIELDS = ["name", "mobile", "occasion", "preferred_date", "guests", "message"] as const;

export type FieldErrors = Partial<Record<keyof EnquiryFields, string>>;

/** Removes spaces, dashes, dots and brackets a visitor may type. */
export function normaliseMobile(input: string): string {
  return input.replace(/[\s\-().]/g, "");
}

export function isPhilippineMobile(input: string): boolean {
  return /^(09\d{9}|\+639\d{9})$/.test(normaliseMobile(input));
}

export function validateField(
  field: keyof EnquiryFields,
  value: string,
  occasions: readonly string[] = [],
): string | undefined {
  const v = value.trim();
  switch (field) {
    case "name":
      if (!v) return "Please tell us your name.";
      if (v.length > 80) return "Please shorten your name to 80 characters.";
      return undefined;
    case "mobile":
      if (!v) return "Please enter your mobile number.";
      if (!isPhilippineMobile(v))
        return "Enter a Philippine mobile number, like 09XX XXX XXXX or +63 9XX XXX XXXX.";
      return undefined;
    case "occasion":
      if (v && occasions.length > 0 && !occasions.includes(v))
        return "Please pick an occasion from the list.";
      return undefined;
    case "message":
      if (!v) return "Please tell us your date and what you are planning.";
      if (v.length > MESSAGE_MAX)
        return `Please keep your message under ${MESSAGE_MAX.toLocaleString("en")} characters.`;
      return undefined;
    case "preferred_date":
      if (!v) return undefined;
      if (!isRealDate(v)) return "Please pick a date from the calendar.";
      if (v < manilaToday()) return "Please pick today or a later date.";
      return undefined;
    case "guests":
      if (!v) return undefined;
      if (!/^\d{1,4}$/.test(v) || Number(v) < 1) return "Please enter the number of guests, like 40.";
      return undefined;
  }
}

export function validateAll(
  fields: EnquiryFields,
  occasions: readonly string[] = [],
): FieldErrors {
  const errors: FieldErrors = {};
  for (const key of ENQUIRY_FIELDS) {
    const error = validateField(key, fields[key], occasions);
    if (error) errors[key] = error;
  }
  return errors;
}
