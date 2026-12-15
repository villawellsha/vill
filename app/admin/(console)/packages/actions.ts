"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { fields, guarded, wholeNumber } from "@/lib/action";
import { getDb } from "@/lib/db";
import { removePackage, removeSlot, savePackage, saveSettings, saveSlot } from "@/lib/packages";
import type { ActionResult } from "@/lib/utils";

const refresh = () => revalidatePath("/", "layout");
const optionalNumber = (v: string) => (v === "" ? null : wholeNumber(v));

export async function savePackageAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  let created = 0;
  const result = await guarded(async () => {
    const f = fields(data, ["id", "code", "name", "group", "summary", "inclusions", "hallId", "roomsNeeded", "pricing", "price", "baseGuests",
      "extraGuestFee", "minGuests", "maxGuests", "damageDeposit", "sortOrder"] as const);
    const id = f.id ? wholeNumber(f.id) : null;
    const saved = await savePackage(await getDb(), id, {
      code: f.code,
      name: f.name,
      group: f.group as "celebrate" | "stay",
      summary: f.summary,
      inclusions: f.inclusions.split(/\r?\n/).map((line) => line.trim()).filter(Boolean),
      hallId: f.hallId ? wholeNumber(f.hallId) : null,
      roomsNeeded: wholeNumber(f.roomsNeeded),
      pricing: f.pricing as "flat" | "per_guest" | "base_plus_extra",
      price: wholeNumber(f.price),
      baseGuests: optionalNumber(f.baseGuests),
      extraGuestFee: optionalNumber(f.extraGuestFee),
      minGuests: wholeNumber(f.minGuests),
      maxGuests: wholeNumber(f.maxGuests),
      damageDeposit: wholeNumber(f.damageDeposit),
      active: data.get("active") === "on",
      sortOrder: f.sortOrder === "" ? 0 : wholeNumber(f.sortOrder),
    });
    refresh();
    if (id === null) created = saved;
    return { ok: true, message: "Package saved. Existing bookings keep their own price." };
  }, "owner");
  if (created) redirect(`/admin/packages/${created}`);
  return result;
}

export async function removePackageAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  let gone = false;
  const result = await guarded(async () => {
    const outcome = await removePackage(await getDb(), wholeNumber(String(data.get("id") ?? "")));
    refresh();
    gone = outcome === "deleted";
    return { ok: true, message: "This package has bookings, so it was switched off instead of deleted. Guests can no longer book it." };
  }, "owner");
  if (gone) redirect("/admin/packages");
  return result;
}

export async function saveSlotAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const f = fields(data, ["packageId", "slotId", "label", "start", "end"] as const);
    await saveSlot(await getDb(), wholeNumber(f.packageId), f.slotId ? wholeNumber(f.slotId) : null, {
      label: f.label, start: f.start, end: f.end, endsNextDay: data.get("endsNextDay") === "on", active: data.get("active") === "on",
    });
    refresh();
    return { ok: true, message: f.slotId ? "Time slot saved." : "Time slot added." };
  }, "owner");
}

export async function removeSlotAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const outcome = await removeSlot(await getDb(), wholeNumber(String(data.get("slotId") ?? "")));
    refresh();
    return { ok: true, message: outcome === "deleted" ? "Time slot deleted." : "This slot has bookings, so it was switched off instead of deleted." };
  }, "owner");
}

export async function saveSettingsAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const f = fields(data, ["gcashNumber", "gcashName", "depositPercent", "fullPaymentDays", "prepMinutes", "guestRoomsTotal", "maxDaysAhead"] as const);
    await saveSettings(await getDb(), {
      gcashNumber: f.gcashNumber,
      gcashName: f.gcashName,
      depositPercent: wholeNumber(f.depositPercent),
      fullPaymentDays: wholeNumber(f.fullPaymentDays),
      prepMinutes: wholeNumber(f.prepMinutes),
      guestRoomsTotal: wholeNumber(f.guestRoomsTotal),
      maxDaysAhead: wholeNumber(f.maxDaysAhead),
    });
    refresh();
    return { ok: true, message: "Settings saved. They apply to new bookings from now on." };
  }, "owner");
}
