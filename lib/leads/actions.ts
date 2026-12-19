"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { FormState } from "@/lib/auth/form-state";
import { officeStaff } from "@/lib/auth/guards";
import { getViewer } from "@/lib/auth/session";
import { formatManilaDateTime } from "@/lib/dates";
import { supabaseConfigured } from "@/lib/env";
import { formReader, type FormReader } from "@/lib/forms/read";
import { dbMessage } from "@/lib/inventory/errors";
import { isUuid } from "@/lib/inventory/ids";
import { tell, tellOffice } from "@/lib/notify/tell";
import { createPublicClient } from "@/lib/supabase/public";
import { createClient } from "@/lib/supabase/server";
import { INQUIRY_STATUSES, STAFF_INQUIRY_SOURCES, VIEWING_STATUSES } from "./constants";
import { manilaSlotTimes, parseTarget } from "./slots";

/**
 * Leads and viewings (rule 51).
 *
 * A visitor's two actions go through rentals.submit_inquiry() and
 * rentals.book_viewing(): the database checks the listing is on show, the
 * consent, the rate limit, the slot's capacity and the person's other
 * viewings. Staff actions run as the signed-in staff member; Row Level
 * Security and the triggers allow or refuse them.
 */

const NOT_SET_UP = "This site is not connected to its database yet. Nothing was sent.";

function contactFields(form: FormReader) {
  const name = form.text("name", { required: "Enter your name.", max: 200 });
  const mobile = form.text("mobile", { max: 40 });
  const email = form.text("email", { max: 320 });
  if (mobile === "" && email === "" && !form.errors.mobile && !form.errors.email) {
    form.errors.mobile = "Enter a mobile number or an email address, so that we can reply.";
  }
  if (email !== "" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) form.errors.email = "That email address does not look right.";
  return { name, mobile, email };
}

/** The person's own session when signed in, so the inquiry is linked to their login; a visitor otherwise. */
async function visitorClient() {
  const viewer = await getViewer();
  return { viewer, supabase: viewer ? await createClient() : await createPublicClient() };
}

export async function askAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const listingId = form.id("listing_id");
  const { name, mobile, email } = contactFields(form);
  const message = form.text("message", { required: "Type your question.", max: 2000, multiline: true });
  if (message !== "" && message.length < 3) form.errors.message = "Type your question.";
  if (!form.checked("consent")) form.errors.consent = "Tick the box to agree to the privacy notice before sending.";
  if (!form.ok) return form.failed("Nothing was sent. Fix the marked fields and send again.");
  if (!listingId) return { ok: false, message: "That listing could not be found.", values: form.values };
  // Filled only by scripts that fill every field.
  if (formData.get("website")) return { ok: false, message: "The message was not sent.", values: form.values };
  if (!supabaseConfigured()) return { ok: false, message: NOT_SET_UP, values: form.values };

  const { supabase } = await visitorClient();
  const { data: inquiryId, error } = await supabase.rpc("submit_inquiry", {
    p_listing_id: listingId,
    p_name: name,
    p_mobile: mobile,
    p_email: email,
    p_message: message,
    p_consent: true,
  });
  if (error || !inquiryId) return { ok: false, message: dbMessage(error ?? {}, "The message was not sent. Try again."), values: form.values };

  await tellOffice({
    kind: "inquiry.new",
    title: "New inquiry",
    body: "A question came in from the public site.",
    link: `/admin/leads/${inquiryId}`,
    dedupeKey: `inquiry:${inquiryId}:new`,
  });
  return {
    ok: true,
    message: "Sent. Our staff will reply to the mobile number or email address you gave. No confirmation email is sent.",
  };
}

export async function bookViewingAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const listingId = form.id("listing_id");
  const slotId = form.id("slot_id", { required: "Choose a viewing time." });
  const { name, mobile, email } = contactFields(form);
  const message = form.text("message", { max: 2000, multiline: true });
  if (!form.checked("consent")) form.errors.consent = "Tick the box to agree to the privacy notice before booking.";
  if (!form.ok) return form.failed("Nothing was booked. Fix the marked fields and try again.");
  if (!listingId || !slotId) return { ok: false, message: "That listing could not be found.", values: form.values };
  if (formData.get("website")) return { ok: false, message: "The viewing was not booked.", values: form.values };
  if (!supabaseConfigured()) return { ok: false, message: NOT_SET_UP, values: form.values };

  const { supabase, viewer } = await visitorClient();
  const { data: slots } = await supabase.rpc("open_viewing_slots", { p_listing_id: listingId });
  const slot = (slots ?? []).find((row) => row.slot_id === slotId);
  if (!slot) {
    return { ok: false, message: "That viewing time is no longer open. Choose another.", errors: { slot_id: "Choose another time." }, values: form.values };
  }
  const { data: viewingId, error } = await supabase.rpc("book_viewing", {
    p_listing_id: listingId,
    p_slot_id: slotId,
    p_name: name,
    p_mobile: mobile,
    p_email: email,
    p_message: message,
    p_consent: true,
  });
  if (error || !viewingId) return { ok: false, message: dbMessage(error ?? {}, "The viewing was not booked. Try again."), values: form.values };

  const when = formatManilaDateTime(slot.starts_at);
  await tellOffice({
    kind: "viewing.booked",
    title: "Viewing booked",
    body: `A viewing was booked from the public site for ${when}.`,
    link: "/admin/leads/viewings",
    dedupeKey: `viewing:${viewingId}:booked`,
  });
  if (viewer) {
    await tell({
      userId: viewer.id,
      kind: "viewing.booked",
      title: "Your viewing is booked",
      body: `Your viewing is booked for ${when} (Manila time). To change or cancel it, contact us.`,
      link: `/listings/${listingId}`,
      dedupeKey: `viewing:${viewingId}:booked`,
    });
  }
  refresh();
  return {
    ok: true,
    message: `Your viewing is booked for ${when} (Manila time). To change or cancel it, contact us. No confirmation email is sent, so please note the time.`,
  };
}

// ---------------------------------------------------------------------------
// Back office: the inquiry board
// ---------------------------------------------------------------------------

export async function createInquiryAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const name = form.text("name", { required: "Enter the person's name.", max: 200 });
  const mobile = form.text("mobile", { max: 40 });
  const email = form.text("email", { max: 320 });
  if (mobile === "" && email === "") form.errors.mobile = "Enter a mobile number or an email address.";
  const source = form.choice("source", STAFF_INQUIRY_SOURCES, "Choose where the inquiry came from.");
  const target = parseTarget(form.text("target", { max: 60 }));
  if (target === "invalid") form.errors.target = "Choose a place from the list, or none.";
  const message = form.text("message", { max: 2000, multiline: true });
  const notes = form.text("notes", { max: 2000, multiline: true });
  if (!form.ok || !source || target === "invalid") return form.failed();

  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data: made, error } = await who.supabase
    .from("inquiries")
    .insert({ name, mobile, email: email.toLowerCase(), source, message, notes, unit_id: target.unitId, bed_id: target.bedId })
    .select("id")
    .single();
  if (error || !made) return { ok: false, message: dbMessage(error ?? {}), values: form.values };
  redirect(`/admin/leads/${made.id}`);
}

export async function setInquiryStatusAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const inquiryId = form.id("id");
  const status = form.choice("status", INQUIRY_STATUSES, "Choose a stage.");
  const lostReason = form.text("lost_reason", { max: 500 });
  if (status === "lost" && lostReason.length < 3) form.errors.lost_reason = "Give a reason for marking this inquiry lost.";
  if (!form.ok || !status) return form.failed("Nothing was changed.");
  if (!inquiryId) return { ok: false, message: "That inquiry could not be found.", values: form.values };

  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data: changed, error } = await who.supabase
    .from("inquiries")
    .update({ status, lost_reason: status === "lost" ? lostReason : "" })
    .eq("id", inquiryId)
    .select("id");
  if (error) return { ok: false, message: dbMessage(error, "Nothing was changed. Try again."), values: form.values };
  if (!changed || changed.length === 0) return { ok: false, message: "That inquiry could not be found.", values: form.values };
  refresh();
  return { ok: true, message: "Stage changed." };
}

export async function updateInquiryAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const inquiryId = form.id("id");
  const assignedTo = form.id("assigned_to");
  const notes = form.text("notes", { max: 2000, multiline: true });
  if (!form.ok) return form.failed();
  if (!inquiryId) return { ok: false, message: "That inquiry could not be found.", values: form.values };

  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data: before } = await who.supabase.from("inquiries").select("assigned_to").eq("id", inquiryId).maybeSingle();
  const { data: changed, error } = await who.supabase.from("inquiries").update({ assigned_to: assignedTo, notes }).eq("id", inquiryId).select("id");
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  if (!changed || changed.length === 0) return { ok: false, message: "That inquiry could not be found.", values: form.values };

  if (assignedTo && assignedTo !== before?.assigned_to && assignedTo !== who.viewer.id) {
    await tell({
      userId: assignedTo,
      kind: "inquiry.assigned",
      title: "An inquiry was assigned to you",
      body: "Open it to see the person's question and how to reach them.",
      link: `/admin/leads/${inquiryId}`,
      dedupeKey: `inquiry:${inquiryId}:assigned:${assignedTo}`,
    });
  }
  refresh();
  return { ok: true, message: "Saved." };
}

// ---------------------------------------------------------------------------
// Back office: viewing slots and viewings
// ---------------------------------------------------------------------------

export async function createSlotAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const propertyId = form.id("property_id", { required: "Choose a property." });
  const date = form.date("date", { required: "Enter the date." });
  const start = form.time("start", "Enter the start time.");
  const end = form.time("end", "Enter the end time.");
  const capacity = form.integer("capacity", { required: "Enter how many people can come.", min: 1, max: 50 });
  const staffId = form.id("staff_id");
  if (start && end && end <= start) form.errors.end = "The end time must be after the start time.";
  if (!form.ok || !propertyId || !date || !start || !end || capacity === null) return form.failed();
  const times = manilaSlotTimes(date, start, end);
  if (new Date(times.endsAt).getTime() <= Date.now()) {
    form.errors.date = "That time has already passed.";
    return form.failed();
  }

  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { error } = await who.supabase
    .from("viewing_slots")
    .insert({ property_id: propertyId, starts_at: times.startsAt, ends_at: times.endsAt, capacity, staff_id: staffId });
  if (error) return { ok: false, message: dbMessage(error), values: form.values };
  refresh();
  return { ok: true, message: `Viewing time added for ${formatManilaDateTime(times.startsAt)}.` };
}

export async function deleteSlotAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const slotId = formData.get("id");
  if (!isUuid(slotId)) return { ok: false, message: "That viewing time could not be found." };
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message };
  const { data: gone, error } = await who.supabase.from("viewing_slots").delete().eq("id", slotId).select("id");
  if (error) {
    return {
      ok: false,
      message: error.code === "23503" ? "People were booked into this time, so it is kept for the record. Cancel their viewings instead." : dbMessage(error, "Nothing was removed. Try again."),
    };
  }
  if (!gone || gone.length === 0) return { ok: false, message: "That viewing time was already removed." };
  refresh();
  return { ok: true, message: "Viewing time removed." };
}

/** Staff book a viewing for someone who asked by phone or in person. */
export async function addViewingAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const form = formReader(formData);
  const inquiryId = form.id("inquiry_id");
  const slotId = form.id("slot_id", { required: "Choose a viewing time." });
  if (!form.ok || !slotId) return form.failed("Nothing was booked.");
  if (!inquiryId) return { ok: false, message: "That inquiry could not be found.", values: form.values };

  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message, values: form.values };
  const { data: made, error } = await who.supabase.from("viewings").insert({ inquiry_id: inquiryId, slot_id: slotId }).select("id").single();
  if (error || !made) return { ok: false, message: dbMessage(error ?? {}, "Nothing was booked. Try again."), values: form.values };

  const [{ data: inquiry }, { data: slot }] = await Promise.all([
    who.supabase.from("inquiries").select("profile_id").eq("id", inquiryId).maybeSingle(),
    who.supabase.from("viewing_slots").select("starts_at").eq("id", slotId).maybeSingle(),
  ]);
  if (inquiry?.profile_id && slot) {
    await tell({
      userId: inquiry.profile_id,
      kind: "viewing.booked",
      title: "Your viewing is booked",
      body: `Our staff booked a viewing for you on ${formatManilaDateTime(slot.starts_at)} (Manila time). To change or cancel it, contact us.`,
      dedupeKey: `viewing:${made.id}:booked`,
    });
  }
  refresh();
  return { ok: true, message: "Viewing booked. Tell the person the time: no message is sent to someone without a login." };
}

export async function setViewingStatusAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const viewingId = formData.get("id");
  const status = String(formData.get("status") ?? "");
  if (!isUuid(viewingId) || !(VIEWING_STATUSES as readonly string[]).includes(status) || status === "booked") {
    return { ok: false, message: "Nothing was changed." };
  }
  const who = await officeStaff();
  if (!who.ok) return { ok: false, message: who.message };
  const { data: changed, error } = await who.supabase
    .from("viewings")
    .update({ status: status as "done" | "no_show" | "cancelled" })
    .eq("id", viewingId)
    .select("id");
  if (error) return { ok: false, message: dbMessage(error, "Nothing was changed. Try again.") };
  if (!changed || changed.length === 0) return { ok: false, message: "That viewing could not be found." };
  refresh();
  return { ok: true, message: status === "cancelled" ? "Viewing cancelled. Tell the person." : "Saved." };
}
