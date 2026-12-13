// Shared by the form in the browser and the server action.

export const MESSAGE_MAX = 1000;

export type EnquiryFields = {
  name: string;
  mobile: string;
  occasion: string;
  message: string;
};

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
  }
}

export function validateAll(
  fields: EnquiryFields,
  occasions: readonly string[] = [],
): FieldErrors {
  const errors: FieldErrors = {};
  for (const key of ["name", "mobile", "occasion", "message"] as const) {
    const error = validateField(key, fields[key], occasions);
    if (error) errors[key] = error;
  }
  return errors;
}
