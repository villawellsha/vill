"use client";

import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { addNamedAction, updateNamedAction } from "./actions";

type Row = { id: number; name: string; inUse: boolean; contact?: string; active?: boolean; wholeOnly?: boolean };

/** Add, rename, and delete (only when nothing uses it). Suppliers can also be deactivated. */
export function NamedList({ kind, rows, noun, emptyHint }: { kind: "category" | "unit" | "supplier"; rows: Row[]; noun: string; emptyHint: string }) {
  const supplier = kind === "supplier";
  return (
    <div>
      {rows.length === 0 ? (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">
          <span className="block font-medium text-foreground">No {noun === "category" ? "categories" : `${noun}s`} yet</span>
          {emptyHint}
        </p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((row) => (
            <li key={row.id} className="px-4 py-2">
              <ActionForm action={updateNamedAction} className="flex flex-wrap items-center gap-2" messageClassName="basis-full">
                <input type="hidden" name="kind" value={kind} />
                <input type="hidden" name="id" value={row.id} />
                <label className="sr-only" htmlFor={`${kind}-${row.id}`}>Name of {noun} {row.name}</label>
                <Input id={`${kind}-${row.id}`} name="name" defaultValue={row.name} required maxLength={supplier ? 60 : kind === "unit" ? 12 : 60} className="min-w-0 flex-1 basis-40" />
                {supplier && (
                  <>
                    <label className="sr-only" htmlFor={`contact-${row.id}`}>Contact for {row.name}</label>
                    <Input id={`contact-${row.id}`} name="contact" defaultValue={row.contact} maxLength={120} placeholder="Contact" className="min-w-0 flex-1 basis-56" />
                  </>
                )}
                {kind === "unit" && (
                  <label className="flex items-center gap-1.5 whitespace-nowrap text-xs" title="Counted in whole numbers (pc, pack). Needed before an item in this unit can be sold in the shop.">
                    <input type="checkbox" name="wholeOnly" value="1" defaultChecked={row.wholeOnly === true} className="size-4" />
                    Whole numbers only
                  </label>
                )}
                {supplier && (row.active ? <Badge tone="green">Active</Badge> : <Badge tone="grey">Inactive</Badge>)}
                <SubmitButton size="sm" variant="secondary" name="intent" value="save">Save</SubmitButton>
                {supplier && (
                  <SubmitButton size="sm" variant="outline" name="intent" value={row.active ? "deactivate" : "activate"} pendingText="…">
                    {row.active ? "Deactivate" : "Activate"}
                  </SubmitButton>
                )}
                {row.inUse ? (
                  <span className="text-xs text-muted-foreground">In use: cannot be deleted</span>
                ) : (
                  <SubmitButton size="sm" variant="outline" name="intent" value="delete" pendingText="…" className="text-red-800">Delete</SubmitButton>
                )}
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
      <div className="border-t border-border bg-muted/40 px-4 py-3">
        <ActionForm action={addNamedAction} resetOnSuccess className="flex flex-wrap items-end gap-2" messageClassName="basis-full">
          <input type="hidden" name="kind" value={kind} />
          <div className="min-w-0 flex-1 basis-40">
            <label htmlFor={`new-${kind}`} className="mb-1 block text-xs font-medium">New {noun}</label>
            <Input id={`new-${kind}`} name="name" required maxLength={supplier ? 60 : kind === "unit" ? 12 : 60} />
          </div>
          {supplier && (
            <div className="min-w-0 flex-1 basis-56">
              <label htmlFor="new-contact" className="mb-1 block text-xs font-medium">Contact (optional)</label>
              <Input id="new-contact" name="contact" maxLength={120} />
            </div>
          )}
          <SubmitButton pendingText="Adding…">Add {noun}</SubmitButton>
        </ActionForm>
      </div>
    </div>
  );
}
