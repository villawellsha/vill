"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { act, fields } from "@/lib/action";
import { RuleError } from "@/lib/db-core";
import { parseQty } from "@/lib/qty";
import {
  addCategory, addSupplier, addUnit, deleteCategory, deleteSupplier, deleteUnit, renameCategory, renameUnit, saveMinimums, setSupplierActive, setUnitWholeOnly, updateSupplier,
} from "@/lib/settings";
import type { ActionResult } from "@/lib/utils";
import { idField } from "@/lib/zod-helpers";

const kind = z.enum(["category", "unit", "supplier"]);
const done = (message: string): ActionResult => {
  revalidatePath("/settings");
  return { ok: true, message };
};

export async function addNamedAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return act("owner", async ({ db, actor }) => {
    const input = fields(data, ["kind", "name", "contact"]);
    const what = kind.parse(input.kind);
    if (what === "category") await addCategory(db, actor, input.name);
    else if (what === "unit") await addUnit(db, actor, input.name);
    else await addSupplier(db, actor, { name: input.name, contact: input.contact });
    return done(`Added ${input.name}.`);
  });
}

export async function updateNamedAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return act("owner", async ({ db, actor }) => {
    const input = fields(data, ["kind", "id", "name", "contact", "intent", "wholeOnly"]);
    const what = kind.parse(input.kind);
    const id = idField("a row").parse(input.id);
    if (input.intent === "delete") {
      if (what === "category") await deleteCategory(db, actor, id);
      else if (what === "unit") await deleteUnit(db, actor, id);
      else await deleteSupplier(db, actor, id);
      return done("Deleted.");
    }
    if (input.intent === "deactivate" || input.intent === "activate") {
      if (what !== "supplier") throw new RuleError("Only suppliers can be deactivated.");
      await setSupplierActive(db, actor, id, input.intent === "activate");
      return done(input.intent === "activate" ? "Supplier is active again." : "Supplier deactivated: it no longer appears on the receive page.");
    }
    if (what === "category") await renameCategory(db, actor, id, input.name);
    else if (what === "unit") {
      await renameUnit(db, actor, id, input.name);
      await setUnitWholeOnly(db, actor, id, input.wholeOnly === "1");
    }
    else await updateSupplier(db, actor, id, { name: input.name, contact: input.contact });
    return done("Saved.");
  });
}

/** The bulk editor: every field is named min-<item id>. */
export async function saveMinimumsAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return act("owner", async ({ db, actor }) => {
    const rows: { itemId: number; minOnHand: number }[] = [];
    for (const [key, value] of data.entries()) {
      const match = /^min-(\d{1,9})$/.exec(key);
      if (!match || typeof value !== "string") continue;
      const minOnHand = parseQty(value);
      if (minOnHand === null) throw new RuleError(`“${value}” is not a valid minimum. Use a number of 0 or more with up to 3 decimals. Nothing was saved.`);
      rows.push({ itemId: Number(match[1]), minOnHand });
    }
    const changed = await saveMinimums(db, actor, rows);
    revalidatePath("/", "layout");
    return { ok: true, message: changed === 0 ? "No minimum was changed." : `Saved ${changed} changed minimum${changed === 1 ? "" : "s"}.` };
  });
}
