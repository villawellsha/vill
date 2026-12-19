"use server";

import { refresh } from "next/cache";
import type { FormState } from "@/lib/auth/form-state";
import { officeStaff, signedIn } from "@/lib/auth/guards";
import { formatManilaDateTime } from "@/lib/dates";
import { formReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { isUuid } from "@/lib/inventory/ids";
import { NOT_TOLD, tell, tellOffice } from "@/lib/notify/tell";
import { isPrivatePath } from "@/lib/storage/private-paths";
import type { ServerSupabase } from "@/lib/supabase/server";
import { liveBookings, settleEndedBookings } from "./settle";

/**
 * Applications and staff holds (rules 13, 48). Every write goes through a
 * database function that checks who is calling; these actions read the form,
 * call it, and tell the people concerned.
 */

async function placeName(supabase: ServerSupabase, row: { unit_id: string | null; bed_id: string | null }): Promise<string> {
  const { data } = await supabase.rpc("place_title", { p_unit_id: row.unit_id, p_bed_id: row.bed_id });
  return data ?? "the place you applied for";
}

/** "Saved. " plus, when the person could not be told from here, a sentence saying so. */
const told = (saved: boolean, message: string) => (saved ? message : `${message} ${NOT_TOLD}`);

// ---------------------------------------------------------------------------
// The applicant
// ---------------------------------------------------------------------------

export async function applyAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const listingId = form.id("listing_id");
  const moveIn = form.date("move_in", { required: "Enter the date you want to move in." });
  const stayMonths = form.integer("stay_months", { min: 1, max: 120 });
  const occupants = form.integer("occupants", { required: "Enter how many people will live there.", min: 1, max: 50 });
  const employer = form.text("employer", { max: 300 });
  const idPath = form.text("id_path", { max: 200 });
  if (!form.checked("consent")) form.errors.consent = "Tick the box to agree to the privacy notice before applying.";
  if (!form.ok || !moveIn || occupants === null) return form.failed("Nothing was sent. Fix the marked fields and send again.");
  if (!listingId) return { ok: false, message: "That listing could not be found.", values: form.values };

  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  if (idPath !== "" && !isPrivatePath(idPath, "ids", who.viewer.id)) {
    return { ok: false, message: "The ID file could not be attached. Choose it again.", values: form.values };
  }

  const { data: applicationId, error } = await who.supabase.rpc("submit_application", {
    p_listing_id: listingId,
    p_move_in: moveIn,
    p_stay_months: stayMonths,
    p_occupants: occupants,
    p_employer: employer,
    p_id_path: idPath === "" ? null : idPath,
    p_consent: true,
  });
  if (error || !applicationId) return { ok: false, message: dbMessage(error ?? {}, "The application was not sent. Try again."), values: form.values };

  await tellOffice({
    kind: "application.submitted",
    title: "New application",
    body: "Someone applied for a place. Open it to review.",
    link: `/admin/bookings/applications/${applicationId}`,
    dedupeKey: `application:${applicationId}:submitted`,
  });
  await tell({
    userId: who.viewer.id,
    kind: "application.submitted",
    title: "We received your application",
    body: "Our staff will review it and tell you the result here.",
    link: "/account/applications",
    dedupeKey: `application:${applicationId}:submitted`,
  });
  return { ok: true, message: "Your application was sent. Follow it under My applications in your account." };
}

export async function attachIdAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const applicationId = formData.get("id");
  const idPath = formData.get("id_path");
  if (!isUuid(applicationId)) return { ok: false, message: "That application could not be found." };
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  if (!isPrivatePath(idPath, "ids", who.viewer.id)) return { ok: false, message: "Choose the file of your ID first, and wait for it to upload." };
  const { error } = await who.supabase.rpc("attach_application_id", { p_application_id: applicationId, p_id_path: idPath });
  if (error) return { ok: false, message: dbMessage(error, "The ID was not attached. Try again.") };
  refresh();
  return { ok: true, message: "ID attached to your application." };
}

export async function withdrawApplicationAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const applicationId = formData.get("id");
  if (!isUuid(applicationId)) return { ok: false, message: "That application could not be found." };
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const held = await liveBookings(who.supabase, { applicationId });
  const { error } = await who.supabase.rpc("withdraw_application", { p_application_id: applicationId });
  if (error) return { ok: false, message: dbMessage(error, "The application was not withdrawn. Try again.") };
  const money = await settleEndedBookings(held);
  await tellOffice({
    kind: "application.withdrawn",
    title: "Application withdrawn",
    body: "An applicant withdrew their application. Any hold made for it was released.",
    link: `/admin/bookings/applications/${applicationId}`,
    dedupeKey: `application:${applicationId}:withdrawn`,
  });
  refresh();
  return { ok: true, message: `Application withdrawn.${money}` };
}

export async function cancelMyReservationAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const reservationId = formData.get("id");
  if (!isUuid(reservationId)) return { ok: false, message: "That booking could not be found." };
  const who = await signedIn();
  if (!who.ok) return { ok: false, message: who.message };
  const held = await liveBookings(who.supabase, { reservationId });
  const { error } = await who.supabase.rpc("end_reservation", { p_reservation_id: reservationId, p_status: "cancelled", p_reason: "Cancelled by the applicant" });
  if (error) return { ok: false, message: dbMessage(error, "The booking was not cancelled. Try again.") };
  const money = await settleEndedBookings(held);
  await tellOffice({
    kind: "reservation.cancelled",
    title: "Hold cancelled by the applicant",
    body: "An applicant cancelled their hold. The place is available again.",
    link: "/admin/bookings",
    dedupeKey: `reservation:${reservationId}:cancelled`,
  });
  refresh();
  return { ok: true, message: `Booking cancelled. The place is no longer held for you.${money}` };
}

// ---------------------------------------------------------------------------
// Office staff
// ---------------------------------------------------------------------------

async function application(supabase: ServerSupabase, id: string) {
  const { data } = await supabase.from("applications").select("id, applicant_id, unit_id, bed_id").eq("id", id).maybeSingle();
  return data;
}

export async function startReviewAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const applicationId = formData.get("id");
  if (!isUuid(applicationId)) return { ok: false, message: "That application could not be found." };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message };
  const { error } = await who.supabase.rpc("start_application_review", { p_application_id: applicationId });
  if (error) return { ok: false, message: dbMessage(error, "Nothing was changed. Try again.") };
  refresh();
  return { ok: true, message: "Under review." };
}

export async function approveApplicationAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const applicationId = form.id("id");
  const note = form.text("note", { max: 1000, multiline: true });
  if (!form.ok) return form.failed("Nothing was changed.");
  if (!applicationId) return { ok: false, message: "That application could not be found.", values: form.values };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase.rpc("approve_application", { p_application_id: applicationId, p_note: note });
  if (error) return { ok: false, message: dbMessage(error, "The application was not approved. Try again."), values: form.values };

  const row = await application(who.supabase, applicationId);
  const saved = row
    ? await tell({
        userId: row.applicant_id,
        kind: "application.approved",
        title: "Your application was approved",
        body: `Your application for ${await placeName(who.supabase, row)} was approved. Our staff will contact you about the lease.`,
        link: "/account/applications",
        dedupeKey: `application:${applicationId}:approved`,
      })
    : false;
  refresh();
  return { ok: true, message: told(saved, "Approved. A draft lease was made for this applicant: open it under Leases to set the terms and activate it.") };
}

export async function declineApplicationAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const applicationId = form.id("id");
  const reason = form.text("reason", { required: "Give a reason for declining. The applicant is told.", max: 1000, multiline: true });
  if (reason !== "" && reason.length < 3) form.errors.reason = "Give a reason for declining. The applicant is told.";
  if (!form.ok) return form.failed("Nothing was changed.");
  if (!applicationId) return { ok: false, message: "That application could not be found.", values: form.values };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const held = await liveBookings(who.supabase, { applicationId });
  const { error } = await who.supabase.rpc("decline_application", { p_application_id: applicationId, p_reason: reason });
  if (error) return { ok: false, message: dbMessage(error, "The application was not declined. Try again."), values: form.values };
  // Rule 48: a paid holding fee goes back in full.
  const money = await settleEndedBookings(held);

  const row = await application(who.supabase, applicationId);
  const saved = row
    ? await tell({
        userId: row.applicant_id,
        kind: "application.declined",
        title: "Your application was declined",
        body: `Your application for ${await placeName(who.supabase, row)} was declined. Reason: ${reason}${money}`,
        link: "/account/applications",
        dedupeKey: `application:${applicationId}:declined`,
      })
    : false;
  refresh();
  return { ok: true, message: told(saved, `Declined. Any hold made for it was released.${money}`) };
}

export async function placeHoldAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const applicationId = form.id("id");
  const days = form.integer("days", { min: 1, max: 90 });
  const note = form.text("note", { max: 1000 });
  if (!form.ok) return form.failed("Nothing was held.");
  if (!applicationId) return { ok: false, message: "That application could not be found.", values: form.values };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data: reservationId, error } = await who.supabase.rpc("place_hold", { p_application_id: applicationId, p_days: days, p_note: note });
  if (error || !reservationId) return { ok: false, message: dbMessage(error ?? {}, "The place was not held. Try again."), values: form.values };

  const [row, { data: hold }] = await Promise.all([
    application(who.supabase, applicationId),
    who.supabase.from("reservations").select("hold_until").eq("id", reservationId).maybeSingle(),
  ]);
  const until = hold?.hold_until ? formatManilaDateTime(hold.hold_until) : "the date our staff gave you";
  const saved = row
    ? await tell({
        userId: row.applicant_id,
        kind: "reservation.held",
        title: "A place is being held for you",
        body: `${await placeName(who.supabase, row)} is held for you until ${until} (Manila time). No payment was taken.`,
        link: "/account/bookings",
        dedupeKey: `reservation:${reservationId}:held`,
      })
    : false;
  refresh();
  return { ok: true, message: told(saved, `Held until ${until}. The place now shows as Reserved and is off the public site.`) };
}

export async function endReservationAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const reservationId = form.id("id");
  const status = form.choice("status", ["cancelled", "declined"] as const, "Choose what to do.");
  const reason = form.text("reason", { required: "Give a reason. The person is told.", max: 1000 });
  if (reason !== "" && reason.length < 3) form.errors.reason = "Give a reason. The person is told.";
  if (!form.ok || !status) return form.failed("Nothing was changed.");
  if (!reservationId) return { ok: false, message: "That reservation could not be found.", values: form.values };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data: row } = await who.supabase.from("reservations").select("id, applicant_id, unit_id, bed_id").eq("id", reservationId).maybeSingle();
  const held = await liveBookings(who.supabase, { reservationId });
  const { error } = await who.supabase.rpc("end_reservation", { p_reservation_id: reservationId, p_status: status, p_reason: reason });
  if (error) return { ok: false, message: dbMessage(error, "Nothing was changed. Try again."), values: form.values };
  // Rule 34: all of a paid holding fee for a decline, the policy's share for a cancellation.
  const money = await settleEndedBookings(held);

  const saved = row?.applicant_id
    ? await tell({
        userId: row.applicant_id,
        kind: `reservation.${status}`,
        title: status === "declined" ? "Your hold was declined" : "Your hold was cancelled",
        body: `The hold on ${await placeName(who.supabase, row)} has ended. Reason: ${reason}${money}`,
        link: "/account/bookings",
        dedupeKey: `reservation:${reservationId}:${status}`,
      })
    : false;
  refresh();
  return { ok: true, message: told(saved, `Hold ${status}. The place is available again.${money}`) };
}
