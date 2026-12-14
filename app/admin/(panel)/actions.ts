"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import type { z } from "zod";
import type { FormState } from "@/components/admin/form";
import { requireAdmin } from "@/lib/auth-server";
import { deleteBlackout } from "@/lib/repo/blackouts";
import { setContent } from "@/lib/repo/content";
import { getInquiry, updateInquiry } from "@/lib/repo/inquiries";
import {
  countBookingsForPackage,
  createPackage,
  deletePackage,
  getPackage,
  getPackageBySlug,
  updatePackage,
} from "@/lib/repo/packages";
import { deleteReview, insertReview, listReviews, setReviewPublished, updateReview } from "@/lib/repo/reviews";
import { saveSettings } from "@/lib/repo/settings";
import {
  changeStatus,
  confirmBooking,
  createAdminBooking,
  createBlackout,
  recordPayment,
} from "@/lib/services/bookings";
import { fieldErrors } from "@/lib/validation";
import {
  aboutSchema,
  adminBookingSchema,
  blackoutSchema,
  faqSchema,
  gallerySchema,
  idSchema,
  imagePathSchema,
  inquiryUpdateSchema,
  locationSchema,
  packageSchema,
  paymentSchema,
  reasonSchema,
  reviewSchema,
  settingsSchema,
  statSchema,
  statusChangeSchema,
} from "@/lib/validation-admin";

// Every action: 1) require the admin session, 2) validate with zod,
// 3) go through lib/repo or lib/services, 4) revalidate.

function echo(fd: FormData): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const key of new Set(fd.keys())) {
    if (key.startsWith("$")) continue;
    out[key] = fd.getAll(key).filter((v): v is string => typeof v === "string");
  }
  return out;
}
const str = (fd: FormData, key: string) => {
  const v = fd.get(key);
  return typeof v === "string" ? v : undefined;
};
const all = (fd: FormData, key: string) => fd.getAll(key).filter((v): v is string => typeof v === "string");
const invalid = (error: z.ZodError, fd: FormData): FormState => ({ ok: false, errors: fieldErrors(error), values: echo(fd) });
const refused = (message: string, fd: FormData): FormState => ({ ok: false, message, values: echo(fd) });

function refreshBookings(id?: number) {
  revalidatePath("/admin", "layout");
  if (id) revalidatePath(`/admin/bookings/${id}`);
}

// ── Bookings ────────────────────────────────────────────────────────────────

export async function confirmBookingAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = idSchema.safeParse({ id: str(fd, "id") });
  if (!parsed.success) return { ok: false, message: "Booking not found." };
  const res = await confirmBooking(parsed.data.id);
  if (!res.ok) return { ok: false, message: res.message };
  refreshBookings(parsed.data.id);
  return { ok: true, message: "Confirmed. The date is now held for this guest." };
}

async function withReason(fd: FormData, to: "declined" | "cancelled"): Promise<FormState> {
  await requireAdmin();
  const parsed = reasonSchema.safeParse({ id: str(fd, "id"), reason: str(fd, "reason") });
  if (!parsed.success) return invalid(parsed.error, fd);
  const res = await changeStatus(parsed.data.id, to, parsed.data.reason);
  if (!res.ok) return refused(res.message, fd);
  refreshBookings(parsed.data.id);
  return { ok: true, message: to === "declined" ? "Request declined." : "Booking cancelled." };
}
export async function declineBookingAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  return withReason(fd, "declined");
}
export async function cancelBookingAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  return withReason(fd, "cancelled");
}

export async function moveBookingAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = statusChangeSchema.safeParse({ id: str(fd, "id"), to: str(fd, "to") });
  if (!parsed.success) return { ok: false, message: "That status change is not allowed." };
  const res = await changeStatus(parsed.data.id, parsed.data.to);
  if (!res.ok) return { ok: false, message: res.message };
  refreshBookings(parsed.data.id);
  return { ok: true, message: parsed.data.to === "ongoing" ? "Marked as started." : "Marked as completed." };
}

export async function recordPaymentAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = paymentSchema.safeParse({
    id: str(fd, "id"),
    kind: str(fd, "kind"),
    amount: str(fd, "amount"),
    method: str(fd, "method"),
    ref: str(fd, "ref"),
    received_at: str(fd, "received_at"),
  });
  if (!parsed.success) return invalid(parsed.error, fd);
  const { id, ...payment } = parsed.data;
  const res = await recordPayment(id, payment);
  if (!res.ok) return refused(res.message, fd);
  refreshBookings(id);
  return { ok: true, message: "Payment recorded." };
}

export async function createBookingAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = adminBookingSchema.safeParse({
    package_id: str(fd, "package_id"),
    kind: str(fd, "kind"),
    date: str(fd, "date"),
    check_in: str(fd, "check_in"),
    check_out: str(fd, "check_out"),
    pax: str(fd, "pax"),
    guest_name: str(fd, "guest_name"),
    mobile: str(fd, "mobile"),
    email: str(fd, "email"),
    occasion: str(fd, "occasion"),
    requests: str(fd, "requests"),
    source: str(fd, "source"),
    status: str(fd, "status"),
    price_override: str(fd, "price_override"),
    price_override_note: str(fd, "price_override_note"),
  });
  if (!parsed.success) return invalid(parsed.error, fd);
  const v = parsed.data;
  const pkg = await getPackage(v.package_id);
  if (!pkg) return refused("Package not found.", fd);
  if (pkg.kind !== v.kind) return refused("Pick the dates again for this package.", fd);
  const res = await createAdminBooking({
    packageId: pkg.id,
    sel: pkg.kind === "stay" ? { checkIn: v.check_in!, checkOut: v.check_out! } : { date: v.date! },
    source: v.source,
    status: v.status,
    priceOverride: v.price_override ?? null,
    priceOverrideNote: v.price_override_note || null,
    guest_name: v.guest_name,
    mobile: v.mobile,
    email: v.email,
    occasion: v.occasion,
    requests: v.requests,
    pax: v.pax,
  });
  if (!res.ok) return refused(res.message, fd);
  // Converting an inquiry: mark it won.
  const inquiryId = Number(str(fd, "inquiry"));
  if (Number.isInteger(inquiryId) && inquiryId > 0) {
    const inquiry = await getInquiry(inquiryId);
    if (inquiry) {
      const note = `Converted to booking ${res.booking.code}.`;
      await updateInquiry(inquiryId, { status: "won", notes: inquiry.notes ? `${inquiry.notes}\n${note}` : note });
    }
  }
  refreshBookings();
  redirect(`/admin/bookings/${res.booking.id}?created=1`);
}

// ── Inquiries ───────────────────────────────────────────────────────────────

export async function updateInquiryAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = inquiryUpdateSchema.safeParse({ id: str(fd, "id"), status: str(fd, "status"), notes: str(fd, "notes") });
  if (!parsed.success) return invalid(parsed.error, fd);
  if (!await getInquiry(parsed.data.id)) return refused("Inquiry not found.", fd);
  await updateInquiry(parsed.data.id, { status: parsed.data.status, notes: parsed.data.notes });
  revalidatePath("/admin", "layout");
  return { ok: true, message: "Saved." };
}

// ── Packages and blackouts ──────────────────────────────────────────────────

export async function savePackageAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = packageSchema.safeParse({
    slug: str(fd, "slug"),
    name: str(fd, "name"),
    kind: str(fd, "kind"),
    tagline: str(fd, "tagline"),
    description: str(fd, "description"),
    occasions: all(fd, "occasions"),
    start_time: str(fd, "start_time"),
    end_time: str(fd, "end_time"),
    end_day_offset: str(fd, "end_day_offset"),
    included_pax: str(fd, "included_pax"),
    max_pax: str(fd, "max_pax"),
    extra_pax_fee: str(fd, "extra_pax_fee"),
    base_rate: str(fd, "base_rate"),
    weekend_rate: str(fd, "weekend_rate"),
    inclusions: str(fd, "inclusions"),
    photos: str(fd, "photos"),
    sort: str(fd, "sort"),
    active: fd.get("active") === "on",
  });
  if (!parsed.success) return invalid(parsed.error, fd);
  const rawId = str(fd, "id");
  const id = rawId ? Number(rawId) : null;
  const clash = await getPackageBySlug(parsed.data.slug);
  if (clash && clash.id !== id) {
    return { ok: false, errors: { slug: "Another package already uses this slug." }, values: echo(fd) };
  }
  if (id) {
    if (!await getPackage(id)) return refused("Package not found.", fd);
    await updatePackage(id, parsed.data);
    revalidatePath("/", "layout");
    return { ok: true, message: "Saved. Existing bookings keep the price they were quoted." };
  }
  const newId = await createPackage(parsed.data);
  revalidatePath("/", "layout");
  redirect(`/admin/packages/${newId}?created=1`);
}

export async function deletePackageAction(fd: FormData): Promise<void> {
  await requireAdmin();
  const parsed = idSchema.safeParse({ id: str(fd, "id") });
  if (!parsed.success) return;
  // Packages with bookings are kept (deactivate them instead).
  if (await countBookingsForPackage(parsed.data.id) > 0) return;
  await deletePackage(parsed.data.id);
  revalidatePath("/", "layout");
  redirect("/admin/packages");
}

export async function createBlackoutAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = blackoutSchema.safeParse({
    start_at: str(fd, "start_at"),
    end_at: str(fd, "end_at"),
    reason: str(fd, "reason"),
    source: str(fd, "source"),
  });
  if (!parsed.success) return invalid(parsed.error, fd);
  const res = await createBlackout(parsed.data);
  if (!res.ok) return refused(res.message, fd);
  revalidatePath("/", "layout");
  return { ok: true, message: "Blackout saved. Those dates are now closed on the website." };
}

export async function deleteBlackoutAction(fd: FormData): Promise<void> {
  await requireAdmin();
  const parsed = idSchema.safeParse({ id: str(fd, "id") });
  if (!parsed.success) return;
  await deleteBlackout(parsed.data.id);
  revalidatePath("/", "layout");
}

// ── Content ─────────────────────────────────────────────────────────────────

export async function saveReviewAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = reviewSchema.safeParse({
    guest_name: str(fd, "guest_name"),
    occasion: str(fd, "occasion"),
    text: str(fd, "text"),
    rating: str(fd, "rating"),
    published: fd.get("published") === "on",
    is_placeholder: fd.get("is_placeholder") === "on",
  });
  if (!parsed.success) return invalid(parsed.error, fd);
  const rawId = str(fd, "id");
  if (rawId) {
    const id = Number(rawId);
    if (!(await listReviews()).some((r) => r.id === id)) return refused("Review not found.", fd);
    await updateReview(id, parsed.data);
  } else {
    await insertReview(parsed.data);
  }
  revalidatePath("/", "layout");
  return { ok: true, message: rawId ? "Review saved." : "Review added." };
}

export async function toggleReviewAction(fd: FormData): Promise<void> {
  await requireAdmin();
  const parsed = idSchema.safeParse({ id: str(fd, "id") });
  if (!parsed.success) return;
  const review = (await listReviews()).find((r) => r.id === parsed.data.id);
  if (!review) return;
  await setReviewPublished(review.id, !review.published);
  revalidatePath("/", "layout");
}

export async function deleteReviewAction(fd: FormData): Promise<void> {
  await requireAdmin();
  const parsed = idSchema.safeParse({ id: str(fd, "id") });
  if (!parsed.success) return;
  await deleteReview(parsed.data.id);
  revalidatePath("/", "layout");
}

export async function saveAboutAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = aboutSchema.safeParse({
    heading: str(fd, "heading"),
    body: str(fd, "body"),
    host: str(fd, "host"),
    included: str(fd, "included"),
    is_placeholder: fd.get("is_placeholder") === "on",
  });
  if (!parsed.success) return invalid(parsed.error, fd);
  await setContent("about", parsed.data);
  revalidatePath("/", "layout");
  return { ok: true, message: "About section saved." };
}

export async function saveLocationAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = locationSchema.safeParse({
    directions: str(fd, "directions"),
    parking: str(fd, "parking"),
    map_query: str(fd, "map_query"),
  });
  if (!parsed.success) return invalid(parsed.error, fd);
  await setContent("location", parsed.data);
  revalidatePath("/", "layout");
  return { ok: true, message: "Location notes saved." };
}

export async function saveBadgesAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const badges = (str(fd, "badges") ?? "")
    .split(/\r?\n/)
    .map((s) => s.trim().slice(0, 60))
    .filter(Boolean)
    .slice(0, 8);
  await setContent("badges", badges);
  revalidatePath("/", "layout");
  return { ok: true, message: "Trust badges saved." };
}

export async function saveHeroAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = imagePathSchema.safeParse(str(fd, "hero_image"));
  if (!parsed.success) return { ok: false, errors: { hero_image: parsed.error.issues[0].message }, values: echo(fd) };
  await setContent("hero_image", parsed.data);
  revalidatePath("/", "layout");
  return { ok: true, message: "Hero image saved." };
}

/**
 * Row-based lists (FAQs, stats, gallery) post parallel arrays, one entry per
 * row. Checkboxes carry the row index. A fully blank row (the "add" row) is skipped.
 */
function rows(fd: FormData, a: string, b: string) {
  const first = all(fd, a);
  const second = all(fd, b);
  const removed = new Set(all(fd, "remove"));
  const flagged = new Set(all(fd, "placeholder"));
  return first
    .map((value, i) => ({ a: value.trim(), b: (second[i] ?? "").trim(), is_placeholder: flagged.has(String(i)), i }))
    .filter((r) => !removed.has(String(r.i)) && (r.a || r.b));
}

export async function saveFaqsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const out = [];
  for (const r of rows(fd, "q", "a")) {
    const parsed = faqSchema.safeParse({ q: r.a, a: r.b });
    if (!parsed.success) return refused(`Question ${r.i + 1}: fill in both the question and the answer.`, fd);
    out.push(parsed.data);
  }
  await setContent("faqs", out);
  revalidatePath("/", "layout");
  return { ok: true, message: "FAQs saved." };
}

export async function saveStatsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const out = [];
  for (const r of rows(fd, "value", "label")) {
    const parsed = statSchema.safeParse({ value: r.a, label: r.b, is_placeholder: r.is_placeholder });
    if (!parsed.success) return refused(`Stat ${r.i + 1}: fill in both the number and the label.`, fd);
    out.push(parsed.data);
  }
  await setContent("stats", out);
  revalidatePath("/", "layout");
  return { ok: true, message: "Stats saved." };
}

export async function saveGalleryAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const out = [];
  for (const r of rows(fd, "src", "alt")) {
    const parsed = gallerySchema.safeParse({ src: r.a, alt: r.b, is_placeholder: r.is_placeholder });
    if (!parsed.success) return refused(`Image ${r.i + 1}: ${parsed.error.issues[0].message}`, fd);
    out.push(parsed.data);
  }
  await setContent("gallery", out);
  revalidatePath("/", "layout");
  return { ok: true, message: "Gallery saved." };
}

// ── Settings ────────────────────────────────────────────────────────────────

export async function saveSettingsAction(_prev: FormState, fd: FormData): Promise<FormState> {
  await requireAdmin();
  const parsed = settingsSchema.safeParse({
    gcash_name: str(fd, "gcash_name"),
    gcash_number: str(fd, "gcash_number"),
    deposit_percent: str(fd, "deposit_percent"),
    buffer_hours: str(fd, "buffer_hours"),
    weekend_days: all(fd, "weekend_days"),
    address: str(fd, "address"),
    mobile_1: str(fd, "mobile_1"),
    mobile_2: str(fd, "mobile_2"),
    landline: str(fd, "landline"),
    email: str(fd, "email"),
    facebook_url: str(fd, "facebook_url"),
    airbnb_url: str(fd, "airbnb_url"),
    rates_are_placeholder: fd.get("rates_are_placeholder") === "on",
  });
  if (!parsed.success) return invalid(parsed.error, fd);
  await saveSettings(parsed.data);
  revalidatePath("/", "layout");
  return { ok: true, message: "Settings saved." };
}
