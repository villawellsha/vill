"use client";

import { useRouter } from "next/navigation";
import * as React from "react";
import { useFormKey } from "@/components/action-form";
import { ItemPicker, type PickerHandle } from "@/components/posting/item-picker";
import { BottomBar, ConfirmDialog, PostedCard, RemoveButton } from "@/components/posting/parts";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import type { PickerItem } from "@/lib/items";
import { parseQty, withUnit } from "@/lib/qty";
import { PURPOSES, purposeLabel } from "@/lib/constants";
import type { PostResult } from "@/lib/stock";
import { cn } from "@/lib/utils";
import { postUseAction } from "./actions";

type Line = { key: number; item: PickerItem; qty: string };

export type BookingChoice = { code: string; label: string };
const NO_BOOKING = "";
const OTHER_REF = "__other__";

/**
 * `bookings` come from the booking system (SPEC-07 6.2). With none, the
 * reference is the plain text box it always was; with some, it is a picker
 * with "Other reference" for free text.
 */
export function UseForm({ items, bookings = [], initialRef = "" }: { items: PickerItem[]; bookings?: BookingChoice[]; initialRef?: string }) {
  const router = useRouter();
  const [formKey, renewKey] = useFormKey();
  const [purpose, setPurpose] = React.useState("");
  const [purposeText, setPurposeText] = React.useState("");
  const startsListed = bookings.some((b) => b.code === initialRef);
  const [refNo, setRefNo] = React.useState(initialRef);
  const [refChoice, setRefChoice] = React.useState(startsListed ? initialRef : initialRef ? OTHER_REF : NO_BOOKING);
  const [note, setNote] = React.useState("");
  const [lines, setLines] = React.useState<Line[]>([]);
  const [confirming, setConfirming] = React.useState(false);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState("");
  const [result, setResult] = React.useState<PostResult | null>(null);
  const pickerRef = React.useRef<PickerHandle>(null);
  const nextKey = React.useRef(1);
  const focusQty = React.useRef<number | null>(null);

  React.useEffect(() => {
    if (focusQty.current !== null) {
      const input = document.getElementById(`qty-${focusQty.current}`) as HTMLInputElement | null;
      // Keyboard users go straight to the quantity; on a touch screen the
      // default of 1 stands and the keypad stays out of the way.
      if (input && window.matchMedia("(pointer: fine)").matches) {
        input.focus();
        input.select();
      }
      focusQty.current = null;
    }
  }, [lines]);

  const addLine = (item: PickerItem) => {
    const key = nextKey.current++;
    focusQty.current = key;
    setLines((current) => [...current, { key, item, qty: "1" }]);
  };

  // The warning uses the total asked for an item across all its lines.
  const totals = new Map<number, number>();
  for (const line of lines) totals.set(line.item.id, (totals.get(line.item.id) ?? 0) + (parseQty(line.qty) ?? 0));
  const parsed = lines.map((l) => ({ ...l, q: parseQty(l.qty), over: (totals.get(l.item.id) ?? 0) > l.item.qty }));
  const linesReady = parsed.length > 0 && parsed.every((l) => l.q !== null && l.q > 0);
  const purposeReady = purpose !== "" && (purpose !== "other" || purposeText.trim() !== "");
  const anyOver = parsed.some((l) => l.over);

  const submit = async () => {
    setPending(true);
    setError("");
    const response = await postUseAction({ formKey, purpose, purposeText, refNo, note, lines: lines.map((l) => ({ itemId: l.item.id, qty: l.qty })) });
    setPending(false);
    if (response.ok && response.data) {
      setResult(response.data);
      setConfirming(false);
      router.refresh();
    } else {
      setError(response.message);
      router.refresh(); // the quantities on hand may have moved
    }
  };

  const again = () => {
    setResult(null);
    setLines([]);
    setRefNo("");
    setRefChoice(NO_BOOKING);
    setNote("");
    setError("");
    renewKey();
  };

  if (result) return <PostedCard result={result} verb="Use posted" onAgain={again} againLabel="Record another use" />;

  const hint = lines.length === 0 ? "Pick an item" : !linesReady ? "Check the quantities" : !purposeReady ? (purpose === "other" ? "Type what it was for" : "Choose a purpose") : "";

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="space-y-3">
          <fieldset>
            <legend className="mb-1 text-sm font-medium">Purpose: where is it going?</legend>
            <div className="grid grid-cols-2 gap-2 md:grid-cols-3" role="radiogroup" aria-label="Purpose">
              {PURPOSES.map((p) => (
                <button
                  key={p.code}
                  type="button"
                  role="radio"
                  aria-checked={purpose === p.code}
                  onClick={() => setPurpose(p.code)}
                  className={cn(
                    "flex min-h-12 items-center justify-center rounded-md border px-2 py-2 text-center text-sm font-medium leading-tight",
                    purpose === p.code ? "border-primary bg-primary text-primary-foreground" : "border-input bg-card hover:bg-muted",
                  )}
                >
                  {purpose === p.code && <span aria-hidden="true" className="mr-1">✓</span>}
                  {p.label}
                </button>
              ))}
            </div>
          </fieldset>
          {purpose === "other" && (
            <Field label="What was it used for?" htmlFor="purposeText">
              <Input id="purposeText" value={purposeText} onChange={(e) => setPurposeText(e.target.value)} maxLength={120} className="h-12 text-base" />
            </Field>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3">
          <h2 className="text-base font-semibold">Items used</h2>
          {lines.length > 0 && (
            <ul className="space-y-2">
              {parsed.map((line) => (
                <li key={line.key} className={cn("rounded-md border p-3", line.over ? "border-red-400 bg-red-50" : "border-border")} data-testid="line">
                  <div className="flex items-center gap-2">
                    <p className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{line.item.name}</span>
                      <span className="text-xs text-muted-foreground">{withUnit(line.item.qty, line.item.unit)} on hand</span>
                    </p>
                    <div className="w-28 shrink-0">
                      <label htmlFor={`qty-${line.key}`} className="sr-only">Quantity of {line.item.name} in {line.item.unit}</label>
                      <div className="relative">
                        <Input
                          id={`qty-${line.key}`} inputMode="decimal" autoComplete="off" className="h-12 pr-10 text-right text-base tabular" value={line.qty}
                          aria-invalid={line.q === null || line.q === 0 || line.over}
                          onChange={(e) => setLines((current) => current.map((l) => (l.key === line.key ? { ...l, qty: e.target.value } : l)))}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") {
                              e.preventDefault();
                              pickerRef.current?.focus();
                            }
                          }}
                        />
                        <span className="pointer-events-none absolute inset-y-0 right-2 flex items-center text-xs text-muted-foreground">{line.item.unit}</span>
                      </div>
                    </div>
                    <RemoveButton label={`Remove ${line.item.name}`} onClick={() => setLines((current) => current.filter((l) => l.key !== line.key))} />
                  </div>
                  {line.over && (
                    <p role="alert" className="mt-2 text-sm font-medium text-red-900">
                      More than is on hand: {withUnit(totals.get(line.item.id) ?? 0, line.item.unit)} asked, only {withUnit(line.item.qty, line.item.unit)} available.
                    </p>
                  )}
                  {(line.q === null || line.q === 0) && <p className="mt-2 text-sm text-red-900">Quantity must be more than 0, with up to 3 decimals.</p>}
                </li>
              ))}
            </ul>
          )}
          <ItemPicker
            ref={pickerRef}
            items={items}
            onPick={addLine}
            alwaysOpen
            label={lines.length === 0 ? "Pick an item (consumables only)" : "Add another item"}
            emptyText="There are no consumable items yet. The owner adds them under Items."
          />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="grid gap-3 md:grid-cols-2">
          {bookings.length === 0 ? (
            <Field label="Booking code or other reference" htmlFor="refNo" hint="Optional.">
              <Input id="refNo" value={refNo} onChange={(e) => setRefNo(e.target.value)} maxLength={60} className="h-12 text-base" />
            </Field>
          ) : (
            <div className="space-y-3">
              <Field label="Booking" htmlFor="refChoice" hint="Optional. From the booking system: 3 days back to 7 days ahead, soonest first.">
                <Select
                  id="refChoice" className="h-12 text-base" value={refChoice}
                  onChange={(e) => {
                    setRefChoice(e.target.value);
                    setRefNo(e.target.value === OTHER_REF || e.target.value === NO_BOOKING ? "" : e.target.value);
                  }}
                >
                  <option value={NO_BOOKING}>No booking</option>
                  {bookings.map((b) => (
                    <option key={b.code} value={b.code}>{b.label}</option>
                  ))}
                  <option value={OTHER_REF}>Other reference (type it)</option>
                </Select>
              </Field>
              {refChoice === OTHER_REF && (
                <Field label="Booking code or other reference" htmlFor="refNo">
                  <Input id="refNo" value={refNo} onChange={(e) => setRefNo(e.target.value)} maxLength={60} className="h-12 text-base" />
                </Field>
              )}
            </div>
          )}
          <Field label="Note" htmlFor="note" hint="Optional.">
            <Input id="note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className="h-12 text-base" />
          </Field>
        </CardContent>
      </Card>

      {error && !confirming && (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900"><span className="font-semibold">Not posted. </span>{error}</p>
      )}

      <BottomBar
        summary={
          <>
            <span className="block font-semibold">{lines.length} line{lines.length === 1 ? "" : "s"}{purpose ? ` · ${purposeLabel(purpose)}` : ""}</span>
            <span className={cn("block text-xs", anyOver ? "font-medium text-red-800" : "text-muted-foreground")}>{anyOver ? "A line is over the quantity on hand" : hint}</span>
          </>
        }
      >
        <Button type="button" className="h-12 px-5 text-base" disabled={!linesReady || !purposeReady || !formKey} onClick={() => { setError(""); setConfirming(true); }} data-testid="review">
          Post use
        </Button>
      </BottomBar>

      {confirming && (
        <ConfirmDialog title="Post this use?" confirmLabel="Confirm" pending={pending} error={error} onConfirm={submit} onCancel={() => setConfirming(false)}>
          <p className="mb-2 text-muted-foreground">
            For <span className="font-medium text-foreground">{purpose === "other" ? `Other: ${purposeText.trim()}` : purposeLabel(purpose)}</span>
            {refNo.trim() ? ` · ref ${refNo.trim()}` : ""}. This takes stock out. It cannot be edited afterwards.
          </p>
          <ul className="divide-y divide-border rounded-md border border-border">
            {parsed.map((line) => (
              <li key={line.key} className="flex justify-between gap-3 px-3 py-2">
                <span className="min-w-0 truncate">{line.item.name}</span>
                <span className="shrink-0 font-medium tabular text-red-800">{withUnit(-(line.q ?? 0), line.item.unit, true)}</span>
              </li>
            ))}
          </ul>
          {anyOver && <p className="mt-2 font-medium text-red-900">A line asks for more than is on hand. Posting will be refused unless stock has arrived since this page loaded.</p>}
        </ConfirmDialog>
      )}
    </div>
  );
}
