import { centavosToInput, pesosToCentavos } from "@/lib/money";
import { PROPERTY_KINDS, PROPERTY_KIND_LABELS, RENT_MODES, RENT_MODE_LABELS, UNIT_TYPES, UNIT_TYPE_LABELS } from "./constants";

/**
 * One description of each inventory form, used twice: the form component
 * draws its fields from it, and the server action parses the posted values
 * with it. The database constraints are the final word; these checks give a
 * plain message before the database has to.
 */

export type FieldKind = "text" | "textarea" | "select" | "money" | "integer" | "decimal" | "checkbox";

export type FieldSpec = {
  name: string;
  label: string;
  kind: FieldKind;
  required?: boolean;
  /** Longest text, or largest number. */
  max?: number;
  min?: number;
  hint?: string;
  options?: readonly { value: string; label: string }[];
  /** Takes the full row width. */
  wide?: boolean;
  pattern?: { test: RegExp; message: string };
};

export type ParsedValue = string | number | boolean | null;

export type ParseResult =
  | { ok: true; data: Record<string, ParsedValue>; values: Record<string, string> }
  | { ok: false; errors: Record<string, string>; values: Record<string, string> };

const options = <T extends string>(values: readonly T[], labels: Record<T, string>) =>
  values.map((value) => ({ value, label: labels[value] }));

const CODE = {
  test: /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,29}$/,
  message: "Use up to 30 letters, digits, spaces, dots, dashes or underscores, starting with a letter or digit.",
};

const TERMS: FieldSpec[] = [
  { name: "monthly_rent", label: "Monthly rent", kind: "money", hint: "In pesos. Needed before publishing." },
  { name: "deposit_months", label: "Deposit months", kind: "integer", required: true, min: 0, max: 24 },
  { name: "advance_months", label: "Advance months", kind: "integer", required: true, min: 0, max: 24 },
  {
    name: "holding_fee",
    label: "Holding fee",
    kind: "money",
    hint: "In pesos. Paid to reserve, then counted toward the first rent. At most one month's rent. Leave 0 for none.",
  },
  { name: "bookable_online", label: "Can be booked online", kind: "checkbox", hint: "Online booking also needs a holding fee above zero." },
];

export const OWNER_FIELDS: FieldSpec[] = [
  { name: "name", label: "Name", kind: "text", required: true, max: 200 },
  { name: "contact", label: "Contact", kind: "text", max: 500, hint: "Phone, email or both." },
  { name: "notes", label: "Notes", kind: "textarea", max: 2000, wide: true },
];

export const PROPERTY_FIELDS: FieldSpec[] = [
  { name: "name", label: "Name", kind: "text", required: true, max: 200 },
  { name: "kind", label: "Kind", kind: "select", required: true, options: options(PROPERTY_KINDS, PROPERTY_KIND_LABELS) },
  { name: "owner_id", label: "Owner", kind: "select", hint: "For reports only. Never shown on the public site." },
  { name: "area", label: "Area", kind: "text", max: 100, hint: "The neighbourhood or district, as visitors would search for it." },
  { name: "address", label: "Address", kind: "textarea", max: 500, wide: true, hint: "Shown on the listing page." },
  { name: "latitude", label: "Map point: latitude", kind: "decimal", min: -90, max: 90, hint: "Optional. With no map point, listings show without a map." },
  { name: "longitude", label: "Map point: longitude", kind: "decimal", min: -180, max: 180 },
  { name: "house_rules", label: "House rules", kind: "textarea", max: 5000, wide: true, hint: "Shown on the listing page." },
  { name: "internal_notes", label: "Internal notes", kind: "textarea", max: 2000, wide: true, hint: "For the back office only." },
];

export const UNIT_FIELDS: FieldSpec[] = [
  { name: "code", label: "Code", kind: "text", required: true, max: 30, pattern: CODE, hint: "Short and unique within the property, like A-1." },
  { name: "name", label: "Name", kind: "text", required: true, max: 200 },
  { name: "type", label: "Type", kind: "select", required: true, options: options(UNIT_TYPES, UNIT_TYPE_LABELS) },
  {
    name: "rent_mode",
    label: "How it is rented",
    kind: "select",
    required: true,
    options: options(RENT_MODES, RENT_MODE_LABELS),
    hint: "Rented by the bed: only its beds are leased, and its status follows its beds.",
  },
  { name: "floor_area_sqm", label: "Floor area", kind: "decimal", min: 0.01, max: 999999, hint: "In square metres. Optional." },
  { name: "capacity", label: "Capacity", kind: "integer", min: 1, max: 500, hint: "People. Optional." },
  { name: "description", label: "Description", kind: "textarea", max: 5000, wide: true, hint: "Needed before publishing." },
  { name: "inclusions", label: "What is included", kind: "textarea", max: 2000, wide: true, hint: "One item per line." },
  ...TERMS,
];

export const BED_FIELDS: FieldSpec[] = [
  { name: "code", label: "Code", kind: "text", required: true, max: 30, pattern: CODE, hint: "Unique within the unit, like 1 or B2." },
  { name: "label", label: "Label", kind: "text", required: true, max: 200, hint: "For example: Lower bunk by the window." },
  ...TERMS,
];

function parseOne(spec: FieldSpec, raw: string): { value: ParsedValue } | { error: string } {
  const text = raw.trim();
  if (spec.kind === "checkbox") return { value: raw === "on" };
  if (text === "") {
    if (spec.required) return { error: `Enter ${article(spec.label)}.` };
    if (spec.kind === "text" || spec.kind === "textarea") return { value: "" };
    if (spec.kind === "money" && spec.name === "holding_fee") return { value: 0 };
    return { value: null };
  }
  switch (spec.kind) {
    case "text":
    case "textarea": {
      // Keep line breaks in long text; a single-line field has none to keep.
      const value = spec.kind === "textarea" ? raw.replace(/\r\n/g, "\n").trim() : text;
      if (spec.max && value.length > spec.max) return { error: `Keep this to ${spec.max} characters or fewer.` };
      if (spec.pattern && !spec.pattern.test.test(value)) return { error: spec.pattern.message };
      return { value };
    }
    case "select": {
      if (spec.options && !spec.options.some((option) => option.value === text)) return { error: "Choose one of the options." };
      return { value: text };
    }
    case "money": {
      const centavos = pesosToCentavos(text);
      if (centavos === null) return { error: "Enter an amount in pesos, like 12000 or 12,000.50." };
      return { value: centavos };
    }
    case "integer": {
      if (!/^\d{1,6}$/.test(text)) return { error: "Enter a whole number." };
      return inRange(spec, Number(text));
    }
    case "decimal": {
      if (!/^-?\d{1,6}(\.\d{1,6})?$/.test(text)) return { error: "Enter a number, like 14.5995." };
      return inRange(spec, Number(text));
    }
  }
  return { value: text };
}

function inRange(spec: FieldSpec, value: number): { value: number } | { error: string } {
  if (spec.min !== undefined && value < spec.min) return { error: `Enter ${spec.min} or more.` };
  if (spec.max !== undefined && value > spec.max) return { error: `Enter ${spec.max} or less.` };
  return { value };
}

function article(label: string): string {
  const word = label.toLowerCase();
  return /^[aeiou]/.test(word) ? `an ${word}` : `a ${word}`;
}

/** Posted form → values to store, or one plain message per field. Typed values are always handed back. */
export function parseFields(specs: readonly FieldSpec[], formData: FormData): ParseResult {
  const data: Record<string, ParsedValue> = {};
  const errors: Record<string, string> = {};
  const values: Record<string, string> = {};
  for (const spec of specs) {
    const posted = formData.get(spec.name);
    const raw = typeof posted === "string" ? posted : "";
    values[spec.name] = raw;
    const parsed = parseOne(spec, raw);
    if ("error" in parsed) errors[spec.name] = parsed.error;
    else data[spec.name] = parsed.value;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors, values };
  return { ok: true, data, values };
}

/** Checks that involve two fields. Returns messages by field name; empty when fine. */
export function checkTerms(data: Record<string, ParsedValue>): Record<string, string> {
  const errors: Record<string, string> = {};
  const rent = data.monthly_rent as number | null;
  const fee = (data.holding_fee as number | null) ?? 0;
  if (fee > 0 && rent === null) errors.holding_fee = "Set the monthly rent before a holding fee.";
  else if (rent !== null && fee > rent) errors.holding_fee = "The holding fee cannot be more than one month's rent.";
  return errors;
}

export function checkProperty(data: Record<string, ParsedValue>): Record<string, string> {
  const errors: Record<string, string> = {};
  if ((data.latitude === null) !== (data.longitude === null)) {
    errors[data.latitude === null ? "latitude" : "longitude"] = "Enter both numbers of the map point, or leave both empty.";
  }
  return errors;
}

export function checkUnit(data: Record<string, ParsedValue>): Record<string, string> {
  const errors = checkTerms(data);
  if (data.type === "commercial" && data.rent_mode === "by_bed") errors.rent_mode = "A commercial space is rented whole.";
  return errors;
}

/** Parsed terms → column names of units and beds. */
export function termColumns(data: Record<string, ParsedValue>) {
  return {
    monthly_rent_centavos: data.monthly_rent as number | null,
    deposit_months: data.deposit_months as number,
    advance_months: data.advance_months as number,
    holding_fee_centavos: (data.holding_fee as number | null) ?? 0,
    bookable_online: data.bookable_online as boolean,
  };
}

/** A stored row → the text each field shows. */
export function fieldValues(specs: readonly FieldSpec[], row: Record<string, unknown> | null): Record<string, string> {
  const out: Record<string, string> = {};
  for (const spec of specs) {
    const column = spec.kind === "money" ? `${spec.name}_centavos` : spec.name;
    const stored = row?.[column];
    if (spec.kind === "checkbox") out[spec.name] = stored === true ? "on" : "";
    else if (stored === null || stored === undefined) out[spec.name] = spec.kind === "integer" && spec.required ? "0" : "";
    else if (spec.kind === "money") out[spec.name] = centavosToInput(Number(stored));
    else out[spec.name] = String(stored);
  }
  return out;
}
