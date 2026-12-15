"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { guarded } from "@/lib/action";
import { getDb } from "@/lib/db";
import { getAdminProduct, removeProduct, saveProduct, type AdminProduct } from "@/lib/products-admin";
import { suite } from "@/lib/suite-app";
import { LINKS_MAX_AGE_MS, refreshLinks } from "@/lib/suite-links";
import type { ActionResult } from "@/lib/utils";

export type SaveProductResult = ActionResult & { product?: AdminProduct };

/** Creates or updates a product. The payload is checked with zod in lib/products-admin.ts. */
export async function saveProductAction(payload: unknown): Promise<SaveProductResult> {
  return guarded<SaveProductResult>(async () => {
    const db = await getDb();
    const isNew = !payload || typeof payload !== "object" || (payload as { id?: unknown }).id == null;
    const id = await saveProduct(db, payload);
    // A SKU typed just now may be one inventory sells here: mark it from inventory's remembered list.
    await refreshLinks(db, suite.runtime(), { maxAgeMs: LINKS_MAX_AGE_MS });
    revalidatePath("/", "layout");
    if (isNew) redirect(`/admin/products/${id}?created=1`);
    const product = await getAdminProduct(db, id);
    return { ok: true, message: "Product saved.", product: product ?? undefined };
  });
}

export async function removeProductAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return guarded(async () => {
    const id = z.coerce.number().int().positive().parse(data.get("id"));
    const outcome = await removeProduct(await getDb(), id);
    revalidatePath("/", "layout");
    if (outcome === "deleted") redirect("/admin/products?removed=1");
    return { ok: true, message: "This product appears in past orders, so it was hidden from the store instead of deleted. Reload to see it marked as not active." };
  });
}
