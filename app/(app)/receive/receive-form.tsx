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
import { formatCentavos, formatPeso, parseCost, parseQty, valueCentavos, withUnit } from "@/lib/qty";
import type { PostResult } from "@/lib/stock";
import { postReceiptAction } from "./actions";

type Line = { key: number; item: PickerItem; qty: string; cost: string };

export function ReceiveForm({ items, suppliers }: { items: PickerItem[]; suppliers: { id: number; name: string }[] }) {
  const router = useRouter();
  const [formKey, renewKey] = useFormKey();
  const [supplierId, setSupplierId] = React.useState("");
  const [refNo, setRefNo] = React.useState("");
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
      input?.focus();
      focusQty.current = null;
    }
  }, [lines]);

  const addLine = (item: PickerItem) => {
    const key = nextKey.current++;
    focusQty.current = key;
    setLines((current) => [...current, { key, item, qty: "", cost: "" }]);
  };
  const update = (key: number, patch: Partial<Line>) => setLines((current) => current.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const backToPicker = (e: React.KeyboardEvent) => {
    if (e.key === "Enter") {
      e.preventDefault();
      pickerRef.current?.focus();
    }
  };

  const parsed = lines.map((l) => ({ ...l, q: parseQty(l.qty), c: parseCost(l.cost) }));
  const lineTotal = (l: (typeof parsed)[number]) => (l.q !== null && l.q > 0 && l.c !== null ? valueCentavos(l.q, l.c) : null);
  const total = parsed.reduce((sum, l) => sum + (lineTotal(l) ?? 0), 0);
  const ready = parsed.length > 0 && parsed.every((l) => lineTotal(l) !== null);

  const submit = async () => {
    setPending(true);
    setError("");
    const response = await postReceiptAction({
      formKey,
      supplierId: supplierId ? Number(supplierId) : null,
      refNo,
      note,
      lines: lines.map((l) => ({ itemId: l.item.id, qty: l.qty, unitCost: l.cost })),
    });
    setPending(false);
    if (response.ok && response.data) {
      setResult(response.data);
      setConfirming(false);
      router.refresh();
    } else {
      setError(response.message);
    }
  };

  const again = () => {
    setResult(null);
    setLines([]);
    setRefNo("");
    setNote("");
    setError("");
    renewKey();
  };

  if (result) return <PostedCard result={result} verb="Receipt posted" onAgain={again} againLabel="Receive more" />;

  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="grid gap-3 md:grid-cols-3">
          <Field label="Supplier" htmlFor="supplier">
            <Select id="supplier" value={supplierId} onChange={(e) => setSupplierId(e.target.value)} className="h-12 text-base">
              <option value="">No supplier</option>
              {suppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Supplier's receipt number" htmlFor="refNo" hint="Optional.">
            <Input id="refNo" value={refNo} onChange={(e) => setRefNo(e.target.value)} maxLength={60} className="h-12 text-base" />
          </Field>
          <Field label="Note" htmlFor="note" hint="Optional.">
            <Input id="note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className="h-12 text-base" />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3">
          <h2 className="text-base font-semibold">Items received</h2>
          {lines.length === 0 ? (
            <p className="rounded-md border border-dashed border-border px-3 py-4 text-sm text-muted-foreground">No lines yet. Pick the first item below.</p>
          ) : (
            <ul className="space-y-2">
              {parsed.map((line) => {
                const sum = lineTotal(line);
                return (
                  <li key={line.key} className="rounded-md border border-border p-3" data-testid="line">
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0">
                        <span className="block truncate font-medium">{line.item.name}</span>
                        <span className="text-xs text-muted-foreground">{line.item.sku} · {withUnit(line.item.qty, line.item.unit)} on hand</span>
                      </p>
                      <RemoveButton label={`Remove ${line.item.name}`} onClick={() => setLines((current) => current.filter((l) => l.key !== line.key))} />
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 md:grid-cols-[1fr_1fr_auto] md:items-end">
                      <div>
                        <label htmlFor={`qty-${line.key}`} className="mb-1 block text-xs font-medium">Quantity ({line.item.unit})</label>
                        <Input
                          id={`qty-${line.key}`} inputMode="decimal" autoComplete="off" className="h-12 text-base tabular" value={line.qty}
                          aria-invalid={line.qty !== "" && (line.q === null || line.q === 0)}
                          onChange={(e) => update(line.key, { qty: e.target.value })} onKeyDown={backToPicker}
                        />
                      </div>
                      <div>
                        <label htmlFor={`cost-${line.key}`} className="mb-1 block text-xs font-medium">Unit cost (₱ per {line.item.unit})</label>
                        <Input
                          id={`cost-${line.key}`} inputMode="decimal" autoComplete="off" className="h-12 text-base tabular" value={line.cost}
                          aria-invalid={line.cost !== "" && line.c === null}
                          onChange={(e) => update(line.key, { cost: e.target.value })} onKeyDown={backToPicker}
                        />
                      </div>
                      <p className="col-span-2 text-right text-sm tabular md:col-span-1 md:pb-3">
                        {sum !== null ? (
                          <>Line total <span className="font-semibold">{formatCentavos(sum)}</span></>
                        ) : (
                          <span className="text-muted-foreground">
                            {line.qty !== "" && (line.q === null || line.q === 0) ? "Quantity must be more than 0, up to 3 decimals." : line.cost !== "" && line.c === null ? "Unit cost must be 0 or more." : "Enter quantity and unit cost."}
                          </span>
                        )}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          <ItemPicker
            ref={pickerRef}
            items={items}
            onPick={addLine}
            label={lines.length === 0 ? "Add an item" : "Add another item"}
            emptyText="There are no active items yet. The owner adds them under Items."
          />
        </CardContent>
      </Card>

      {error && !confirming && (
        <p role="alert" className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900"><span className="font-semibold">Not posted. </span>{error}</p>
      )}

      <BottomBar
        summary={
          lines.length === 0 ? (
            <span className="text-muted-foreground">No lines yet</span>
          ) : (
            <>
              <span className="block text-muted-foreground">{lines.length} line{lines.length === 1 ? "" : "s"}</span>
              <span className="font-semibold tabular">Total {formatCentavos(total)}</span>
            </>
          )
        }
      >
        <Button type="button" className="h-12 px-5 text-base" disabled={!ready || !formKey} onClick={() => { setError(""); setConfirming(true); }} data-testid="review">
          Review and post
        </Button>
      </BottomBar>

      {confirming && (
        <ConfirmDialog title="Post this receipt?" confirmLabel="Post receipt" pending={pending} error={error} onConfirm={submit} onCancel={() => setConfirming(false)}>
          <p className="mb-2 text-muted-foreground">
            {supplierId ? suppliers.find((s) => String(s.id) === supplierId)?.name : "No supplier"}
            {refNo.trim() ? ` · receipt ${refNo.trim()}` : ""}. This adds stock and updates the average cost. It cannot be edited afterwards.
          </p>
          <ul className="divide-y divide-border rounded-md border border-border">
            {parsed.map((line) => (
              <li key={line.key} className="flex justify-between gap-3 px-3 py-2">
                <span className="min-w-0 truncate">{line.item.name}</span>
                <span className="shrink-0 text-right tabular">
                  <span className="font-medium text-green-800">{withUnit(line.q ?? 0, line.item.unit, true)}</span> at {formatPeso(line.c ?? 0)}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-right font-semibold tabular">Total {formatCentavos(total)}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
