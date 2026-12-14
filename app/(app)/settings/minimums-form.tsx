"use client";

import { ActionForm, SubmitButton } from "@/components/action-form";
import { Input } from "@/components/ui/input";
import { Table, Td, Th } from "@/components/ui/table";
import { saveMinimumsAction } from "./actions";

export type MinimumRow = { id: number; sku: string; name: string; category: string; unit: string; onHand: string; min: string; active: boolean };

/** One table, all items, one Save. */
export function MinimumsForm({ rows }: { rows: MinimumRow[] }) {
  return (
    <ActionForm action={saveMinimumsAction} messageClassName="px-4 pb-3">
      <Table>
        <thead>
          <tr>
            <Th>Item</Th>
            <Th>Category</Th>
            <Th className="text-right">On hand</Th>
            <Th className="text-right">Minimum on hand</Th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id} className={row.active ? undefined : "text-muted-foreground"}>
              <Td className="min-w-40">
                <span className="font-medium">{row.name}</span>
                <span className="block text-xs text-muted-foreground">{row.sku}{row.active ? "" : " · inactive"}</span>
              </Td>
              <Td className="whitespace-nowrap">{row.category}</Td>
              <Td className="whitespace-nowrap text-right tabular">{row.onHand}</Td>
              <Td className="text-right">
                <label htmlFor={`min-${row.id}`} className="sr-only">Minimum on hand for {row.name} in {row.unit}</label>
                <span className="inline-flex items-center gap-2">
                  <Input id={`min-${row.id}`} name={`min-${row.id}`} defaultValue={row.min} inputMode="decimal" autoComplete="off" className="w-24 text-right tabular" />
                  <span className="w-10 text-left text-xs text-muted-foreground">{row.unit}</span>
                </span>
              </Td>
            </tr>
          ))}
        </tbody>
      </Table>
      <div className="sticky bottom-0 flex items-center gap-3 border-t border-border bg-card px-4 py-3">
        <SubmitButton>Save all minimums</SubmitButton>
        <span className="text-sm text-muted-foreground">Only changed rows are written.</span>
      </div>
    </ActionForm>
  );
}
