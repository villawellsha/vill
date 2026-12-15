"use client";

import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { buttonVariants } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import type { ActionResult } from "@/lib/utils";

type Option = { id: number; name: string; wholeOnly?: boolean };
export type ItemFormValues = {
  id?: number; sku: string; name: string; categoryId: number | ""; unitId: number | ""; kind: string; minOnHand: string; storageNote: string; active: boolean; soldInShop?: boolean;
};

export function ItemForm({
  action, values, categories, units, kindLocked = false, cancelHref,
}: {
  action: (previous: ActionResult, data: FormData) => Promise<ActionResult>;
  values: ItemFormValues;
  categories: Option[];
  units: Option[];
  kindLocked?: boolean;
  cancelHref: string;
}) {
  const editing = values.id !== undefined;
  return (
    <ActionForm action={action} className="grid gap-4 md:grid-cols-2">
      {editing && <input type="hidden" name="id" value={values.id} />}
      <Field label="SKU" htmlFor="sku" hint="For example AMN-0007. Must be unique.">
        <Input id="sku" name="sku" defaultValue={values.sku} required maxLength={30} autoCapitalize="characters" />
      </Field>
      <Field label="Name" htmlFor="name">
        <Input id="name" name="name" defaultValue={values.name} required maxLength={80} />
      </Field>
      <Field label="Category" htmlFor="categoryId">
        <Select id="categoryId" name="categoryId" defaultValue={values.categoryId} required>
          <option value="">Choose…</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </Select>
      </Field>
      <Field label="Unit" htmlFor="unitId">
        <Select id="unitId" name="unitId" defaultValue={values.unitId} required>
          <option value="">Choose…</option>
          {units.map((u) => (
            <option key={u.id} value={u.id}>{u.name}{u.wholeOnly ? "" : " (decimals)"}</option>
          ))}
        </Select>
      </Field>
      <Field
        label="Kind"
        htmlFor="kind"
        hint={kindLocked ? "Locked: this item already has use movements." : "Consumable: used up. Reusable: owned and kept, never “used”."}
      >
        {kindLocked ? (
          <>
            <input type="hidden" name="kind" value={values.kind} />
            <Select id="kind" defaultValue={values.kind} disabled>
              <option value="consumable">Consumable</option>
              <option value="reusable">Reusable</option>
            </Select>
          </>
        ) : (
          <Select id="kind" name="kind" defaultValue={values.kind} required>
            <option value="consumable">Consumable</option>
            <option value="reusable">Reusable</option>
          </Select>
        )}
      </Field>
      <Field label="Minimum on hand" htmlFor="minOnHand" hint="The alarm level: at or below this the item shows as Low.">
        <Input id="minOnHand" name="minOnHand" inputMode="decimal" defaultValue={values.minOnHand} required />
      </Field>
      <Field label="Storage note" htmlFor="storageNote" className="md:col-span-2" hint="Where it is kept. Optional.">
        <Textarea id="storageNote" name="storageNote" defaultValue={values.storageNote} maxLength={200} />
      </Field>
      <div className="md:col-span-2">
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" name="soldInShop" value="1" defaultChecked={values.soldInShop === true} className="mt-0.5 size-4" />
          <span>
            <span className="font-medium">Sold in the shop</span>
            <span className="block text-xs text-muted-foreground">
              Links this item to the online shop product with the same SKU, so sales there take stock out here. Consumable items in a whole-number unit only.
            </span>
          </span>
        </label>
      </div>
      {editing ? (
        <Field label="Status" htmlFor="active" hint="Inactive items are hidden from receive and use, and are never low.">
          <Select id="active" name="active" defaultValue={values.active ? "1" : "0"}>
            <option value="1">Active</option>
            <option value="0">Inactive</option>
          </Select>
        </Field>
      ) : (
        <>
          <Field label="Opening quantity" htmlFor="openingQty" hint="Optional. Posted as a receipt with the reference OPENING.">
            <Input id="openingQty" name="openingQty" inputMode="decimal" />
          </Field>
          <Field label="Opening unit cost (₱)" htmlFor="openingCost" hint="Optional. What one unit cost.">
            <Input id="openingCost" name="openingCost" inputMode="decimal" />
          </Field>
        </>
      )}
      <div className="col-span-full flex gap-2">
        <SubmitButton>{editing ? "Save changes" : "Add item"}</SubmitButton>
        <Link href={cancelHref} className={buttonVariants({ variant: "outline" })}>Cancel</Link>
      </div>
    </ActionForm>
  );
}
