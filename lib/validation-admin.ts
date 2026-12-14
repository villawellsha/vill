import { z } from "zod";
import {
  dateSchema,
  dateTimeSchema,
  mobileSchema,
  nameSchema,
  optionalEmail,
  paxSchema,
  timeSchema,
} from "@/lib/validation";
import {
  BLACKOUT_SOURCES,
  BOOKING_SOURCES,
  BOOKING_STATUSES,
  INQUIRY_STATUSES,
  INQUIRY_TYPES,
  OCCASION_SLUGS,
  PACKAGE_KINDS,
  PAYMENT_KINDS,
  PAYMENT_METHODS,
} from "@/lib/types";

// zod schemas for the back office server actions.

const id = z.coerce.number().int().positive();
const pesos = (label: string) =>
  z.coerce.number({ message: `${label}: enter whole pesos.` }).int(`${label}: whole pesos only.`).min(0).max(100_000_000);
const lines = z
  .string()
  .default("")
  .transform((v) => v.split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
const blankToNull = (v: unknown) => (v === "" || v == null ? null : v);

export const idSchema = z.object({ id });

export const reasonSchema = z.object({ id, reason: z.string().trim().min(2, "Please give a reason.").max(500) });

export const statusChangeSchema = z.object({ id, to: z.enum(["ongoing", "completed"]) });

export const paymentSchema = z.object({
  id,
  kind: z.enum(PAYMENT_KINDS),
  amount: z.coerce.number({ message: "Enter the amount in whole pesos." }).int("Whole pesos only.").min(1, "Enter an amount above 0.").max(100_000_000),
  method: z.enum(PAYMENT_METHODS),
  ref: z.string().trim().max(80).default("").transform((v) => v || null),
  received_at: dateTimeSchema,
});

export const adminBookingSchema = z
  .object({
    package_id: id,
    kind: z.enum(PACKAGE_KINDS),
    date: z.preprocess(blankToNull, dateSchema.nullable()).optional(),
    check_in: z.preprocess(blankToNull, dateSchema.nullable()).optional(),
    check_out: z.preprocess(blankToNull, dateSchema.nullable()).optional(),
    pax: paxSchema,
    guest_name: nameSchema,
    mobile: mobileSchema,
    email: optionalEmail,
    occasion: z.enum(OCCASION_SLUGS, "Choose an occasion."),
    requests: z.string().trim().max(1000).default(""),
    source: z.enum(BOOKING_SOURCES),
    status: z.enum(["pending", "confirmed"]),
    price_override: z.preprocess(blankToNull, pesos("Price override").nullable()).optional(),
    price_override_note: z.string().trim().max(300).default(""),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "event" && !v.date) ctx.addIssue({ code: "custom", path: ["date"], message: "Pick the event date." });
    if (v.kind === "stay") {
      if (!v.check_in) ctx.addIssue({ code: "custom", path: ["check_in"], message: "Pick the check-in date." });
      if (!v.check_out) ctx.addIssue({ code: "custom", path: ["check_out"], message: "Pick the check-out date." });
      if (v.check_in && v.check_out && v.check_out <= v.check_in) {
        ctx.addIssue({ code: "custom", path: ["check_out"], message: "Check-out must be after check-in." });
      }
    }
    if (v.price_override != null && !v.price_override_note) {
      ctx.addIssue({ code: "custom", path: ["price_override_note"], message: "Say why the price was changed." });
    }
  });

export const inquiryUpdateSchema = z.object({
  id,
  status: z.enum(INQUIRY_STATUSES),
  notes: z.string().trim().max(2000).default(""),
});

export const packageSchema = z
  .object({
    slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Lowercase letters, numbers and dashes only.").max(60),
    name: z.string().trim().min(2, "Give the package a name.").max(80),
    kind: z.enum(PACKAGE_KINDS),
    tagline: z.string().trim().max(160).default(""),
    description: z.string().trim().max(2000).default(""),
    occasions: z.array(z.enum(OCCASION_SLUGS)).default([]),
    start_time: timeSchema,
    end_time: timeSchema,
    end_day_offset: z.coerce.number().int().min(0).max(7),
    included_pax: z.coerce.number().int().min(1, "At least 1.").max(1000),
    max_pax: z.coerce.number().int().min(1, "At least 1.").max(1000),
    extra_pax_fee: pesos("Extra-guest fee"),
    base_rate: pesos("Weekday rate"),
    weekend_rate: pesos("Weekend rate"),
    inclusions: lines,
    photos: lines,
    sort: z.coerce.number().int().min(0).max(999).default(0),
    active: z.boolean(),
  })
  .superRefine((v, ctx) => {
    if (v.max_pax < v.included_pax) {
      ctx.addIssue({ code: "custom", path: ["max_pax"], message: "Maximum guests cannot be below guests included." });
    }
    if (v.kind === "event" && v.end_day_offset === 0 && v.end_time <= v.start_time) {
      ctx.addIssue({ code: "custom", path: ["end_time"], message: "End time must be after start time (or set 'ends next day')." });
    }
  });

export const blackoutSchema = z
  .object({
    start_at: dateTimeSchema,
    end_at: dateTimeSchema,
    reason: z.string().trim().min(2, "Say what this block is for.").max(200),
    source: z.enum(BLACKOUT_SOURCES),
  })
  .refine((v) => v.end_at > v.start_at, { path: ["end_at"], message: "The end must be after the start." });

export const reviewSchema = z.object({
  guest_name: z.string().trim().min(2, "Enter the guest's name.").max(80),
  occasion: z.union([z.enum(OCCASION_SLUGS), z.literal("")]).default(""),
  text: z.string().trim().min(5, "Enter the review text.").max(1000),
  rating: z.coerce.number().int().min(1).max(5),
  published: z.boolean(),
  is_placeholder: z.boolean(),
});

export const aboutSchema = z.object({
  heading: z.string().trim().max(120).default(""),
  body: z.string().trim().max(4000).default(""),
  host: z.string().trim().max(1000).default(""),
  included: lines,
  is_placeholder: z.boolean(),
});

export const locationSchema = z.object({
  directions: z.string().trim().max(2000).default(""),
  parking: z.string().trim().max(1000).default(""),
  map_query: z.string().trim().max(300).default(""),
});

export const faqSchema = z.object({ q: z.string().trim().min(3).max(200), a: z.string().trim().min(3).max(2000) });
export const statSchema = z.object({
  value: z.string().trim().min(1).max(20),
  label: z.string().trim().min(2).max(80),
  is_placeholder: z.boolean(),
});
export const gallerySchema = z.object({
  src: z.string().trim().min(1).max(500).refine((v) => v.startsWith("/") || /^https?:\/\//.test(v), "Use a path starting with / or a full URL."),
  alt: z.string().trim().min(3, "Describe the photo (alt text).").max(200),
  is_placeholder: z.boolean(),
});
export const imagePathSchema = z
  .string()
  .trim()
  .min(1, "Enter a path or URL.")
  .max(500)
  .refine((v) => v.startsWith("/") || /^https?:\/\//.test(v), "Use a path starting with / or a full URL.");

export const settingsSchema = z.object({
  gcash_name: z.string().trim().max(80).default(""),
  gcash_number: z.string().trim().min(1, "Enter the GCash number.").max(40),
  deposit_percent: z.coerce.number({ message: "Enter a number." }).int("Whole number.").min(0).max(100),
  buffer_hours: z.coerce.number({ message: "Enter a number." }).min(0).max(48),
  weekend_days: z.array(z.coerce.number().int().min(0).max(6)).default([]),
  address: z.string().trim().min(5).max(200),
  mobile_1: z.string().trim().max(30).default(""),
  mobile_2: z.string().trim().max(30).default(""),
  landline: z.string().trim().max(30).default(""),
  email: z.email("Enter a valid email."),
  facebook_url: z.union([z.url("Enter a full URL."), z.literal("")]).default(""),
  airbnb_url: z.union([z.url("Enter a full URL, or leave blank."), z.literal("")]).default(""),
  rates_are_placeholder: z.boolean(),
});

export const bookingFilterSchema = z.object({
  status: z.enum(BOOKING_STATUSES).optional().catch(undefined),
  kind: z.enum(PACKAGE_KINDS).optional().catch(undefined),
  from: dateSchema.optional().catch(undefined),
  to: dateSchema.optional().catch(undefined),
  q: z.string().trim().max(80).optional().catch(undefined),
});

export const inquiryFilterSchema = z.object({
  type: z.enum(INQUIRY_TYPES).optional().catch(undefined),
  status: z.enum(INQUIRY_STATUSES).optional().catch(undefined),
});
