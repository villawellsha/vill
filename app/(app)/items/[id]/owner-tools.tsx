"use client";

import * as React from "react";
import { ActionForm, FormKeyInput, SubmitButton } from "@/components/action-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { ADJUST_REASONS } from "@/lib/constants";
import { parseQty, withUnit } from "@/lib/qty";
import { adjustAction, correctCostAction } from "./actions";

/** Owner only. Movements cannot be edited, so mistakes are corrected with these two ledger entries. */
export function OwnerTools({ itemId, unit, name, qty, canCorrectCost = true }: { itemId: number; unit: string; name: string; qty: number; canCorrectCost?: boolean }) {
  const [reason, setReason] = React.useState("damaged");
  return (
    <div className="mb-4 grid gap-4 lg:grid-cols-2">
      <Card>
        <CardHeader>
          <CardTitle>Adjust quantity</CardTitle>
          <span className="text-xs text-muted-foreground">Damaged, lost, retired, found. Never changes the average cost.</span>
        </CardHeader>
        <CardContent>
          <ActionForm
            action={adjustAction}
            resetOnSuccess
            className="grid grid-cols-2 gap-3"
            confirm={(data) => {
              const amount = parseQty(String(data.get("qty") ?? "")) ?? 0;
              const remove = data.get("direction") === "remove";
              const after = qty + (remove ? -amount : amount);
              return `${remove ? "Remove" : "Add"} ${withUnit(amount, unit)} ${remove ? "from" : "to"} ${name}?\n\nOn hand goes from ${withUnit(qty, unit)} to ${withUnit(after, unit)}. This is posted to the ledger and cannot be edited.`;
            }}
          >
            <FormKeyInput />
            <input type="hidden" name="itemId" value={itemId} />
            <Field label="Change" htmlFor="direction">
              <Select id="direction" name="direction" defaultValue="remove">
                <option value="remove">Remove (−)</option>
                <option value="add">Add (+)</option>
              </Select>
            </Field>
            <Field label={`Quantity (${unit})`} htmlFor="adj-qty">
              <Input id="adj-qty" name="qty" inputMode="decimal" required autoComplete="off" />
            </Field>
            <Field label="Reason" htmlFor="reason" className={reason === "other" ? "" : "col-span-2"}>
              <Select id="reason" name="reason" value={reason} onChange={(e) => setReason(e.target.value)}>
                {ADJUST_REASONS.map((r) => (
                  <option key={r.code} value={r.code}>{r.label}</option>
                ))}
              </Select>
            </Field>
            {reason === "other" && (
              <Field label="What happened" htmlFor="reasonText">
                <Input id="reasonText" name="reasonText" required maxLength={120} />
              </Field>
            )}
            <Field label="Note" htmlFor="adj-note" className="col-span-2" hint="Optional.">
              <Input id="adj-note" name="note" maxLength={200} />
            </Field>
            <div className="col-span-2">
              <SubmitButton pendingText="Posting…">Post adjustment</SubmitButton>
            </div>
          </ActionForm>
        </CardContent>
      </Card>

      {/* The suite Manager is the owner without cost corrections (SPEC-07 section 5). */}
      {canCorrectCost && <Card>
        <CardHeader>
          <CardTitle>Correct cost</CardTitle>
          <span className="text-xs text-muted-foreground">For a receipt typed with the wrong price. Never changes the quantity.</span>
        </CardHeader>
        <CardContent>
          <ActionForm
            action={correctCostAction}
            resetOnSuccess
            className="grid gap-3"
            confirm={(data) => `Set the average cost of ${name} to ₱${String(data.get("newCost") ?? "").trim()} per ${unit}?\n\nThis is posted to the ledger as a cost correction and cannot be edited.`}
          >
            <FormKeyInput />
            <input type="hidden" name="itemId" value={itemId} />
            <Field label={`New average cost (₱ per ${unit})`} htmlFor="newCost">
              <Input id="newCost" name="newCost" inputMode="decimal" required autoComplete="off" />
            </Field>
            <Field label="Reason" htmlFor="cost-reason">
              <Input id="cost-reason" name="reason" required maxLength={120} placeholder="For example: receipt typed as 985 instead of 98.50" />
            </Field>
            <div>
              <SubmitButton pendingText="Posting…">Post cost correction</SubmitButton>
            </div>
          </ActionForm>
        </CardContent>
      </Card>}
    </div>
  );
}
