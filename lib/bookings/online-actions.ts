"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/lib/auth/form-state";
import { signedIn } from "@/lib/auth/guards";
import { privilegedSql } from "@/lib/db/privileged";
import { siteUrl } from "@/lib/env";
import { formReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { isUuid } from "@/lib/inventory/ids";
import { tell } from "@/lib/notify/tell";
import { onlinePayment } from "@/lib/payments/availability";
import { isPrivatePath } from "@/lib/storage/private-paths";
import type { Json, PolicyTier } from "@/lib/supabase/database.types";
import { readTiers } from "./policy";

/**
 * Online booking (rules 42-49). The browser sends which listing and the
 * person's details. The holding fee is read by the database; the fee the
 * page showed is sent back only to be compared, so the amount charged is the
 * amount shown (rule 44). Nothing here marks a fee as paid: only the
 * gateway's signed webhook does (rule 32).
 */

const OFF = "Online booking is not available on this site right now. You can apply for this place instead: applying is free.";

/** Details, review, then payment: makes the reservation and its order, and sends the person to the gateway's page. */
export async function startBookingAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const listingId = form.id("listing_id");
  const expectedFee = form.integer("expected_fee", { required: "Reload the page and try again.", min: 1, max: 999_999_999 });
  const reuse = formData.get("has_application") === "1";
  const moveIn = reuse ? null : form.date("move_in", { required: "Enter the date you want to move in." });
  const stayMonths = reuse ? null : form.integer("stay_months", { min: 1, max: 120 });
  const occupants = reuse ? null : form.integer("occupants", { required: "Enter how many people will live there.", min: 1, max: 50 });
  const employer = reuse ? "" : form.text("employer", { max: 300 });
  const idPath = reuse ? "" : form.text("id_path", { max: 200 });
  if (!form.checked("consent")) form.errors.consent = "Tick the box to agree to the privacy notice before booking.";
  if (!form.checked("agree_policy")) form.errors.agree_policy = "Tick the box to agree to the cancellation policy before paying.";
  if (!form.ok) return form.failed("Nothing was charged. Fix the marked fields and try again.");
  if (!listingId || expectedFee === null) return { ok: false, message: "That listing could not be found. Nothing was charged.", values: form.values };

  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  if (idPath !== "" && !isPrivatePath(idPath, "ids", who.viewer.id)) {
    return { ok: false, message: "The ID file could not be attached. Choose it again. Nothing was charged.", values: form.values };
  }
  const online = onlinePayment();
  if (!online.on) return { ok: false, message: OFF, values: form.values };

  const { data: orderId, error } = await who.supabase.rpc("start_booking", {
    p_listing_id: listingId,
    p_move_in: moveIn,
    p_stay_months: stayMonths,
    p_occupants: occupants,
    p_employer: employer,
    p_id_path: idPath === "" ? null : idPath,
    p_consent: true,
    p_expected_fee_centavos: expectedFee,
  });
  if (error || !orderId) return { ok: false, message: dbMessage(error ?? {}, "The booking could not be started. Nothing was charged."), values: form.values };

  const [{ data: order }, { data: items }] = await Promise.all([
    who.supabase.from("orders").select("id, total_centavos").eq("id", orderId).maybeSingle(),
    who.supabase.from("order_items").select("description, amount_centavos").eq("order_id", orderId).order("created_at"),
  ]);
  // Cancelling the order cancels the reservation with it, so the place is free again (rule 8).
  const failed = async (): Promise<FormState> => {
    await who.supabase.rpc("cancel_order", { p_order_id: orderId });
    refresh();
    return { ok: false, message: "The payment page could not be opened, so the place was not reserved. Nothing was charged. Try again in a minute.", values: form.values };
  };
  if (!order || !items || items.length === 0) return failed();

  const checkout = await online.gateway.createCheckout({
    orderId: order.id,
    amountCentavos: order.total_centavos,
    description: "Holding fee",
    lines: items.map((item) => ({ name: item.description || "Holding fee", amountCentavos: item.amount_centavos })),
    successUrl: `${siteUrl()}/account/orders/${order.id}`,
    cancelUrl: `${siteUrl()}/account/orders/${order.id}`,
  });
  if (!checkout.ok) return failed();
  try {
    await privilegedSql().query("select rentals.order_attach_checkout($1, $2, $3, $4)", [order.id, online.gateway.name, checkout.reference, checkout.url]);
  } catch {
    await online.gateway.expireCheckout(checkout.reference);
    return failed();
  }
  redirect(checkout.url);
}

// ---------------------------------------------------------------------------
// Check-in by booking code (rule 49): office staff, or a caretaker of the property.
// ---------------------------------------------------------------------------

const readCode = (formData: FormData) => {
  const typed = formData.get("code");
  return typeof typed === "string" ? typed.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 16) : "";
};

export async function checkInAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const code = readCode(formData);
  if (code === "") return { ok: false, message: "Enter the booking code." };
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const { data, error } = await who.supabase.rpc("check_in", { p_code: code });
  if (error || !data) return { ok: false, message: dbMessage(error ?? {}, "The check-in was not recorded. Try again.") };
  const out = data as { applicant_id?: string | null; reservation_id?: string; place?: string | null; inspection_id?: string | null };
  if (out.applicant_id && out.reservation_id) {
    await tell({
      userId: out.applicant_id,
      kind: "reservation.checked_in",
      title: "You are checked in",
      body: `Welcome. You were checked in${out.place ? ` to ${out.place}` : ""} with booking code ${code}.`,
      link: "/account/bookings",
      dedupeKey: `reservation:${out.reservation_id}:checked_in`,
    });
  }
  // Rule 49: check-in opens the move-in checklist.
  if (out.inspection_id && isUuid(out.inspection_id)) redirect(`/admin/checklists/${out.inspection_id}?from=check-in`);
  refresh();
  return { ok: true, message: `Checked in: booking ${code}.` };
}

// ---------------------------------------------------------------------------
// Cancellation policies (rule 47): admin only; the database checks.
// ---------------------------------------------------------------------------

export async function savePolicyAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const id = form.id("id");
  const name = form.text("name", { required: "Give the policy a name.", max: 100 });
  const active = form.checked("active");
  const tiers: PolicyTier[] | string = readTiers(form.text("tiers", { required: "Enter at least one line.", max: 1000, multiline: true }));
  if (typeof tiers === "string" && !form.errors.tiers) form.errors.tiers = tiers;
  if (!form.ok || typeof tiers === "string") return form.failed("Nothing was saved. Fix the marked fields and try again.");
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  if (who.viewer.role !== "admin") return { ok: false, message: "Only an admin can change cancellation policies.", values: form.values };
  const { error } = await who.supabase.rpc("save_cancellation_policy", { p_id: id, p_name: name, p_tiers: tiers as unknown as Json, p_active: active });
  if (error) return { ok: false, message: dbMessage(error, "The policy was not saved."), values: form.values };
  refresh();
  return {
    ok: true,
    message: active
      ? "Saved and in force. New bookings take this policy; bookings already made keep the one they were made under."
      : "Saved, not in force. While no policy is in force, places cannot be booked online: visitors apply instead.",
  };
}
