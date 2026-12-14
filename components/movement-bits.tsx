import Link from "next/link";
import { Badge, type Tone } from "@/components/ui/badge";
import type { MovementView } from "@/lib/movements";
import { withUnit } from "@/lib/qty";
import { purposeLabel } from "@/lib/constants";
import { cn } from "@/lib/utils";

const TONE: Record<string, Tone> = { Receive: "green", Use: "amber", Adjust: "grey", "Count variance": "grey", "Cost correction": "blue" };

export function TypeBadge({ label }: { label: string }) {
  return <Badge tone={TONE[label] ?? "grey"}>{label}</Badge>;
}

/** Signed and coloured, with the unit; the sign carries the meaning without colour. */
export function SignedQty({ qty, unit }: { qty: number; unit: string }) {
  if (qty === 0) return <span className="tabular text-muted-foreground">no change</span>;
  return <span className={cn("tabular whitespace-nowrap font-medium", qty > 0 ? "text-green-800" : "text-red-800")}>{withUnit(qty, unit, true)}</span>;
}

export function DocLink({ docNo }: { docNo: string }) {
  return (
    <Link prefetch={false} href={`/movements/doc/${encodeURIComponent(docNo)}`} className="whitespace-nowrap font-medium text-primary underline underline-offset-2">
      {docNo}
    </Link>
  );
}

/** Supplier for a receipt, purpose for a use. */
export function SupplierOrPurpose({ m }: { m: MovementView }) {
  if (m.type === "use") return <>{m.purpose === "other" && m.purposeText ? `Other: ${m.purposeText}` : purposeLabel(m.purpose)}</>;
  return <>{m.supplier ?? ""}</>;
}
