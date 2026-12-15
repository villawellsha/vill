"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { act, fields } from "@/lib/action";
import { createItem, updateItem } from "@/lib/items";
import type { ActionResult } from "@/lib/utils";
import { idField, optionalCost, optionalQty, optionalText, qtyField, requiredText } from "@/lib/zod-helpers";

const base = {
  sku: requiredText("SKU", 30),
  name: requiredText("Name", 80),
  categoryId: idField("a category"),
  unitId: idField("a unit"),
  kind: z.enum(["consumable", "reusable"], { message: "Choose a kind." }),
  minOnHand: qtyField("Minimum on hand"),
  storageNote: optionalText("Storage note", 200),
  // A checkbox: "1" when ticked, missing (read as "") when not.
  soldInShop: z.string().transform((v) => v === "1"),
};
const createSchema = z.object({ ...base, openingQty: optionalQty("Opening quantity"), openingCost: optionalCost("Opening unit cost") });
const updateSchema = z.object({ ...base, id: idField("an item"), active: z.string() });

export async function createItemAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return act("owner", async ({ db, actor }) => {
    const input = createSchema.parse(fields(data, ["sku", "name", "categoryId", "unitId", "kind", "minOnHand", "storageNote", "soldInShop", "openingQty", "openingCost"]));
    const id = await createItem(db, actor, input);
    revalidatePath("/items");
    redirect(`/items/${id}`);
  });
}

export async function updateItemAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return act("owner", async ({ db, actor }) => {
    const input = updateSchema.parse(fields(data, ["id", "sku", "name", "categoryId", "unitId", "kind", "minOnHand", "storageNote", "soldInShop", "active"]));
    await updateItem(db, actor, input.id, { ...input, active: input.active === "1" });
    revalidatePath("/items");
    redirect(`/items/${input.id}`);
  });
}
