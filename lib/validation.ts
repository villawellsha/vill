import { z } from "zod";
import { isValidDate, isValidTime } from "@/lib/time";
import { OCCASION_SLUGS } from "@/lib/types";

// Shared zod schemas. Safe to import from client components (no server code).

/** Accepts 09XXXXXXXXX or +639XXXXXXXXX (spaces and dashes ignored); returns +639XXXXXXXXX. */
export function normalizeMobile(input: string): string | null {
  const v = input.replace(/[\s-]/g, "");
  if (/^09\d{9}$/.test(v)) return `+63${v.slice(1)}`;
  if (/^\+639\d{9}$/.test(v)) return v;
  return null;
}

export const MOBILE_ERROR = "Enter a PH mobile number like 09184232041 or +639184232041.";

export const mobileSchema = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const n = normalizeMobile(v);
    if (!n) {
      ctx.addIssue({ code: "custom", message: MOBILE_ERROR });
      return z.NEVER;
    }
    return n;
  });

export const dateSchema = z.string().refine(isValidDate, "Pick a valid date.");
export const timeSchema = z.string().refine(isValidTime, "Use a 24-hour time like 14:00.");
export const dateTimeSchema = z
  .string()
  .refine((v) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v) && isValidDate(v.slice(0, 10)) && isValidTime(v.slice(11)), "Pick a date and time.");

const optionalText = (max: number) => z.string().trim().max(max).optional().default("");
export const optionalEmail = z
  .string()
  .trim()
  .max(120)
  .optional()
  .transform((v) => v || null)
  .pipe(z.email("Enter a valid email, or leave it blank.").nullable());

export const nameSchema = z.string().trim().min(2, "Please enter your name.").max(80);
export const paxSchema = z.coerce.number().int("Whole number of guests.").min(1, "At least 1 guest.").max(1000);
export const occasionSchema = z.enum(OCCASION_SLUGS, "Choose an occasion.");

/** Step ①–③ of /book: what, when, how many, which package. */
export const selectionSchema = z
  .discriminatedUnion("kind", [
    z.object({ kind: z.literal("event"), date: dateSchema, pax: paxSchema, pkg: z.string().min(1).max(80) }),
    z.object({
      kind: z.literal("stay"),
      check_in: dateSchema,
      check_out: dateSchema,
      pax: paxSchema,
      pkg: z.string().min(1).max(80),
    }),
  ])
  .refine((v) => v.kind !== "stay" || v.check_out > v.check_in, {
    message: "Check-out must be after check-in.",
    path: ["check_out"],
  });

/** Step ④ of /book. */
export const guestDetailsSchema = z.object({
  guest_name: nameSchema,
  mobile: mobileSchema,
  email: optionalEmail,
  occasion: occasionSchema,
  requests: optionalText(1000),
});

export const inquirySchema = z.object({
  type: z.enum(["message", "consultation", "quote"]),
  name: nameSchema,
  mobile: mobileSchema,
  email: optionalEmail,
  occasion: z.union([occasionSchema, z.literal("")]).optional().transform((v) => v || null),
  preferred_date: z.union([dateSchema, z.literal("")]).optional().transform((v) => v || null),
  preferred_time: optionalText(40),
  pax: z.union([paxSchema, z.literal("")]).optional().transform((v) => (v === "" || v == null ? null : v)),
  budget: optionalText(60).transform((v) => v || null),
  message: z.string().trim().max(2000).default(""),
});

/** Flatten zod issues into { field: first message }. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    if (!out[key]) out[key] = issue.message;
  }
  return out;
}
