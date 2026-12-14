import Link from "next/link";
import { DocLink, SignedQty, SupplierOrPurpose, TypeBadge } from "@/components/movement-bits";
import { Table, Td, Th } from "@/components/ui/table";
import { formatDateTime } from "@/lib/dates";
import type { MovementView } from "@/lib/movements";
import { formatPeso } from "@/lib/qty";

/** The ledger table. The unit cost column exists for the owner only. */
export function MovementTable({ rows, showCost, linkDocs = true }: { rows: MovementView[]; showCost: boolean; linkDocs?: boolean }) {
  return (
    <Table>
      <thead>
        <tr>
          <Th>When</Th>
          <Th>Document</Th>
          <Th>Type</Th>
          <Th>Item</Th>
          <Th className="text-right">Quantity</Th>
          {showCost && <Th className="text-right">Unit cost</Th>}
          <Th>Reference</Th>
          <Th>Supplier or purpose</Th>
          <Th>Reason / note</Th>
          <Th>Who</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map((m) => (
          <tr key={m.id} className="hover:bg-muted/50">
            <Td className="whitespace-nowrap tabular">{formatDateTime(m.at)}</Td>
            <Td>{linkDocs ? <DocLink docNo={m.docNo} /> : <span className="whitespace-nowrap">{m.docNo}</span>}</Td>
            <Td><TypeBadge label={m.typeLabel} /></Td>
            <Td className="min-w-40">
              <Link prefetch={false} href={`/items/${m.itemId}`} className="font-medium text-primary underline underline-offset-2">{m.itemName}</Link>
              <span className="block text-xs text-muted-foreground">{m.sku}</span>
            </Td>
            <Td className="text-right"><SignedQty qty={m.qtyDelta} unit={m.unit} /></Td>
            {showCost && <Td className="text-right tabular">{m.unitCost === null ? "" : formatPeso(m.unitCost)}</Td>}
            <Td className="whitespace-nowrap">{m.refNo}</Td>
            <Td className="whitespace-nowrap"><SupplierOrPurpose m={m} /></Td>
            <Td className="min-w-40">{[m.reason, m.note].filter(Boolean).join(" · ")}</Td>
            <Td className="whitespace-nowrap">{m.actorName} <span className="text-muted-foreground">({m.actor})</span></Td>
          </tr>
        ))}
      </tbody>
    </Table>
  );
}
