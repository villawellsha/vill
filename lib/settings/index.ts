import { z } from "zod";
import type { Sql } from "@/lib/db/sql";
import { pesosToCentavos } from "@/lib/money";

/**
 * The settings the app knows, with their types and defaults (SPEC §12.1).
 * Later build steps add keys here and in a migration that seeds the same
 * default; tests/db/settings.test.ts fails when the two differ.
 *
 * No business fact is assumed: business details start empty and the owner
 * fills them in on the admin settings screen.
 */

type Kind = "integer" | "percent" | "centavos" | "choice" | "text";

type Definition<T> = {
  kind: Kind;
  schema: z.ZodType<T>;
  default: T;
  label: string;
  help: string;
  unit?: string;
  group: "Booking" | "Leasing" | "Late payment" | "Refunds" | "Utilities" | "Checklists" | "Business details";
  isPublic: boolean;
  choices?: readonly { value: string; label: string }[];
  multiline?: boolean;
};

const wholeNumber = (min: number, max: number) => z.number().int().min(min).max(max);
const centavos = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const shortText = z.string().max(300);

function define<T>(definition: Definition<T>): Definition<T> {
  return definition;
}

export const SETTINGS = {
  order_expiry_minutes: define({
    kind: "integer",
    schema: wholeNumber(1, 1440),
    default: 30,
    label: "Unpaid checkout lifetime",
    help: "How long an online checkout stays open before it expires.",
    unit: "minutes",
    group: "Booking",
    isPublic: false,
  }),
  hold_days: define({
    kind: "integer",
    schema: wholeNumber(1, 90),
    default: 3,
    label: "Hold after the fee is paid",
    help: "How long a unit or bed stays reserved once the holding fee is paid.",
    unit: "days",
    group: "Booking",
    isPublic: false,
  }),
  lease_ending_alert_days: define({
    kind: "integer",
    schema: wholeNumber(1, 365),
    default: 30,
    label: "Lease ending alert",
    help: "How many days before a lease ends the office and the tenant are told.",
    unit: "days",
    group: "Leasing",
    isPublic: false,
  }),
  notice_period_days: define({
    kind: "integer",
    schema: wholeNumber(0, 365),
    default: 30,
    label: "Notice period",
    help: "How much notice a tenant must give when asking to move out early.",
    unit: "days",
    group: "Leasing",
    isPublic: false,
  }),
  extension_fee_centavos: define({
    kind: "centavos",
    schema: centavos,
    default: 0,
    label: "Extension fee",
    help: "Charged once when a lease extension is approved. 0 for none.",
    unit: "₱",
    group: "Leasing",
    isPublic: false,
  }),
  early_move_out_fee_centavos: define({
    kind: "centavos",
    schema: centavos,
    default: 0,
    label: "Early move-out fee",
    help: "Charged once when an early move-out is approved. 0 for none.",
    unit: "₱",
    group: "Leasing",
    isPublic: false,
  }),
  grace_days: define({
    kind: "integer",
    schema: wholeNumber(0, 60),
    default: 5,
    label: "Grace days",
    help: "Days after the due date before a late fee is added.",
    unit: "days",
    group: "Late payment",
    isPublic: false,
  }),
  late_fee_kind: define({
    kind: "choice",
    schema: z.enum(["percent", "fixed"]),
    default: "percent" as "percent" | "fixed",
    label: "Late fee type",
    help: "A percent of the rent charge, or one fixed amount.",
    group: "Late payment",
    isPublic: false,
    choices: [
      { value: "percent", label: "Percent of the rent charge" },
      { value: "fixed", label: "Fixed amount" },
    ],
  }),
  late_fee_percent: define({
    kind: "percent",
    schema: z.number().min(0).max(100),
    default: 2,
    label: "Late fee percent",
    help: "Used when the late fee type is percent.",
    unit: "%",
    group: "Late payment",
    isPublic: false,
  }),
  late_fee_fixed_centavos: define({
    kind: "centavos",
    schema: centavos,
    default: 0,
    label: "Late fee fixed amount",
    help: "Used when the late fee type is fixed.",
    unit: "₱",
    group: "Late payment",
    isPublic: false,
  }),
  reminder_days_before: define({
    kind: "integer",
    schema: wholeNumber(0, 30),
    default: 3,
    label: "Reminder before the due date",
    help: "A tenant is reminded this many days before a charge is due. 0 for no early reminder.",
    unit: "days",
    group: "Late payment",
    isPublic: false,
  }),
  reminder_days_after: define({
    kind: "integer",
    schema: wholeNumber(0, 60),
    default: 3,
    label: "Reminder after the due date",
    help: "A tenant is reminded again this many days after an unpaid charge was due.",
    unit: "days",
    group: "Late payment",
    isPublic: false,
  }),
  staff_refund_limit_centavos: define({
    kind: "centavos",
    schema: centavos,
    default: 500_000,
    label: "Staff refund limit",
    help: "Staff may refund up to this amount. A larger refund needs an admin.",
    unit: "₱",
    group: "Refunds",
    isPublic: false,
  }),
  electric_rate_centavos: define({
    kind: "centavos",
    schema: centavos,
    default: 0,
    label: "Electricity rate per kWh",
    help: "What a tenant pays for each kWh on the meter. Leave at 0 until you set a rate: no electricity charge is made while it is 0.",
    unit: "₱",
    group: "Utilities",
    isPublic: false,
  }),
  water_rate_centavos: define({
    kind: "centavos",
    schema: centavos,
    default: 0,
    label: "Water rate per cubic metre",
    help: "What a tenant pays for each cubic metre on the meter. Leave at 0 until you set a rate: no water charge is made while it is 0.",
    unit: "₱",
    group: "Utilities",
    isPublic: false,
  }),
  utility_due_days: define({
    kind: "integer",
    schema: wholeNumber(0, 60),
    default: 7,
    label: "Days to pay a utility charge",
    help: "A utility charge is due this many days after it is made.",
    unit: "days",
    group: "Utilities",
    isPublic: false,
  }),
  checklist_areas: define({
    kind: "text",
    schema: z.string().max(2000),
    default: "",
    label: "Checklist areas",
    help: "One per line, for example Walls, Floor, Door. Each new move-in checklist starts with these lines, plus one line for each item of furniture or appliance of the place.",
    group: "Checklists",
    isPublic: false,
    multiline: true,
  }),
  business_name: define({
    kind: "text",
    schema: shortText,
    default: "",
    label: "Registered name",
    help: "Shown on receipts and the site.",
    group: "Business details",
    isPublic: true,
  }),
  business_address: define({
    kind: "text",
    schema: z.string().max(500),
    default: "",
    label: "Address",
    help: "Shown on receipts and the site.",
    group: "Business details",
    isPublic: true,
    multiline: true,
  }),
  business_contact: define({
    kind: "text",
    schema: shortText,
    default: "",
    label: "Contact numbers",
    help: "Shown on receipts and the site.",
    group: "Business details",
    isPublic: true,
  }),
  business_email: define({
    kind: "text",
    schema: z.union([z.literal(""), z.email()]),
    default: "",
    label: "Email",
    help: "Shown on receipts and the site.",
    group: "Business details",
    isPublic: true,
  }),
  business_payment_instructions: define({
    kind: "text",
    schema: z.string().max(1000),
    default: "",
    label: "Where offline payments are sent",
    help: "Shown to tenants next to their charges: for example the bank account or e-wallet number to send to, and office hours for cash.",
    group: "Business details",
    isPublic: true,
    multiline: true,
  }),
  business_privacy_notice: define({
    kind: "text",
    schema: z.string().max(20000),
    default: "",
    label: "Privacy notice",
    help: "The full text of your privacy notice, shown on the Privacy notice page that every form links to. Leave a blank line between paragraphs. While this is empty the page says the notice has not been supplied yet.",
    group: "Business details",
    isPublic: true,
    multiline: true,
  }),
  business_tax_details: define({
    kind: "text",
    schema: shortText,
    default: "",
    label: "Tax details",
    help: "For example the TIN, as it should appear on receipts.",
    group: "Business details",
    isPublic: true,
  }),
};

export type SettingKey = keyof typeof SETTINGS;
export type SettingsValues = { [K in SettingKey]: (typeof SETTINGS)[K]["default"] };

export const SETTING_KEYS = Object.keys(SETTINGS) as SettingKey[];
export const SETTING_GROUPS = ["Booking", "Leasing", "Late payment", "Refunds", "Utilities", "Checklists", "Business details"] as const;

export const SETTING_DEFAULTS = Object.fromEntries(
  SETTING_KEYS.map((key) => [key, SETTINGS[key].default]),
) as SettingsValues;

export function isSettingKey(key: string): key is SettingKey {
  return Object.prototype.hasOwnProperty.call(SETTINGS, key);
}

/** Stored rows → typed values. A missing or unreadable row gives the default; unknown keys are dropped. */
export function resolveSettings(rows: readonly { key: string; value: unknown }[]): SettingsValues {
  const values: Record<string, unknown> = { ...SETTING_DEFAULTS };
  for (const row of rows) {
    if (!isSettingKey(row.key)) continue;
    const parsed = SETTINGS[row.key].schema.safeParse(row.value);
    if (parsed.success) values[row.key] = parsed.data;
  }
  return values as SettingsValues;
}

/** For server code on the privileged connection (rules, the scheduled route). */
export async function loadSettings(sql: Sql): Promise<SettingsValues> {
  const rows = await sql.query<{ key: string; value: unknown }>("select key, value from rentals.settings");
  return resolveSettings(rows);
}

export type ParsedInput = { ok: true; value: string | number } | { ok: false; message: string };

/** One typed form field → the value to store, or a plain message. */
export function parseSettingInput(key: SettingKey, input: string): ParsedInput {
  const definition = SETTINGS[key];
  const text = input.trim();
  let candidate: unknown;
  switch (definition.kind) {
    case "integer":
      if (!/^\d{1,9}$/.test(text)) return { ok: false, message: "Enter a whole number." };
      candidate = Number(text);
      break;
    case "percent":
      if (!/^\d{1,3}(\.\d{1,2})?$/.test(text)) return { ok: false, message: "Enter a percent, like 2 or 2.5." };
      candidate = Number(text);
      break;
    case "centavos": {
      const amount = pesosToCentavos(text);
      if (amount === null) return { ok: false, message: "Enter an amount in pesos, like 5000 or 5,000.50." };
      candidate = amount;
      break;
    }
    default:
      candidate = text;
  }
  const parsed = (definition.schema as z.ZodType<string | number>).safeParse(candidate);
  if (!parsed.success) {
    return { ok: false, message: rangeMessage(key) };
  }
  return { ok: true, value: parsed.data };
}

function rangeMessage(key: SettingKey): string {
  switch (SETTINGS[key].kind) {
    case "integer":
      return key === "grace_days" ? "Enter a whole number from 0 to 60." : "That number is outside the allowed range.";
    case "percent":
      return "Enter a percent from 0 to 100.";
    case "choice":
      return "Choose one of the options.";
    case "centavos":
      return "That amount is too large.";
    default:
      return key === "business_email" ? "Enter an email address, or leave it empty." : "That text is too long.";
  }
}
