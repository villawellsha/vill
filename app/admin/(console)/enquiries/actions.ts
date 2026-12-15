"use server";

import { revalidatePath } from "next/cache";
import { guarded } from "@/lib/action";
import { getDb } from "@/lib/db";
import { updateEnquiry } from "@/lib/enquiries";
import type { EnquiryStatus } from "@/lib/types";
import type { ActionResult } from "@/lib/utils";

/** Status and notes of one enquiry. Owner and Manager. */
export async function saveEnquiryAction(_p: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async (user) => {
    const id = Number(data.get("enquiryId"));
    const typed = String(data.get("handledBy") ?? "").trim();
    await updateEnquiry(await getDb(), Number.isInteger(id) && id > 0 ? id : 0, {
      status: String(data.get("status") ?? "") as EnquiryStatus,
      notes: String(data.get("notes") ?? ""),
      handledBy: typed || user.name,
    });
    revalidatePath("/admin", "layout");
    return { ok: true, message: "Saved." };
  });
}
