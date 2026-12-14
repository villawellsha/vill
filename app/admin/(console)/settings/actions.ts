"use server";

import { revalidatePath } from "next/cache";
import { guarded } from "@/lib/action";
import { getDb } from "@/lib/db";
import { saveSettings } from "@/lib/settings";
import type { ActionResult } from "@/lib/utils";

const KEYS = ["free_shipping_threshold", "gcash_number", "gcash_name", "shipping_fee_ncr", "shipping_fee_luzon", "shipping_fee_vismin", "low_stock_threshold"] as const;

export async function saveSettingsAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const raw = Object.fromEntries(KEYS.map((key) => [key, String(data.get(key) ?? "")]));
    await saveSettings(await getDb(), raw);
    revalidatePath("/", "layout");
    return { ok: true, message: "Settings saved. They apply to the next order; past orders keep their totals." };
  });
}
