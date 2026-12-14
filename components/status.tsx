import { Badge } from "@/components/ui/badge";
import type { StockStatus } from "@/lib/stock";
import type { Kind } from "@/lib/types";

/** Status in words plus colour, never colour alone. */
export function StatusBadge({ status }: { status: StockStatus }) {
  if (status === "inactive") return <Badge tone="grey">Inactive</Badge>;
  if (status === "out") return <Badge tone="red">Out of stock</Badge>;
  if (status === "low") return <Badge tone="red">Low</Badge>;
  return <Badge tone="green">OK</Badge>;
}

export function KindBadge({ kind }: { kind: Kind }) {
  return kind === "reusable" ? <Badge tone="blue">Reusable</Badge> : <Badge tone="outline">Consumable</Badge>;
}

export function SampleDataNote() {
  return (
    <p className="mb-4 rounded-md border border-blue-300 bg-blue-50 px-3 py-2 text-sm text-blue-900">
      <strong>Sample data.</strong> These items, suppliers and movements are placeholders to show how the system works. They are not the
      villa&rsquo;s real stock. Run <code>npm run db:empty</code> to start with a clean list.
    </p>
  );
}
