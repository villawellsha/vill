import { chargeBalance, chargesOutstanding } from "@/lib/billing/constants";
import { formatManilaDay } from "@/lib/dates";
import { CHARGE_STATUS_LABELS, CHARGE_TYPE_LABELS, chargesTotal } from "@/lib/leases/constants";
import { formatPesos } from "@/lib/money";
import type { ChargeRow } from "@/lib/supabase/database.types";

type Charge = Pick<ChargeRow, "id" | "type" | "period_start" | "period_end" | "amount_centavos" | "paid_centavos" | "due_date" | "status" | "description" | "void_reason">;

/** What a charge is for, in one line. */
export function chargeLabel(charge: Pick<ChargeRow, "type" | "description" | "period_start" | "period_end">): string {
  const period = charge.period_start && charge.period_end ? `: ${formatManilaDay(charge.period_start)} to ${formatManilaDay(charge.period_end)}` : "";
  return `${charge.description || CHARGE_TYPE_LABELS[charge.type]}${period}`;
}

/** The charge schedule of a lease, with what was paid on each, as a list that fits a narrow screen. */
export function ChargesList({ charges }: { charges: readonly Charge[] }) {
  if (charges.length === 0) return <p className="text-sm text-muted">No charges yet. They are created when the lease is activated.</p>;
  return (
    <div className="space-y-2">
      <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
        {charges.map((charge) => (
          <li key={charge.id} className={`flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm ${charge.status === "void" ? "text-muted" : ""}`}>
            <div className="min-w-0">
              <p className="font-medium">{chargeLabel(charge)}</p>
              <p className="text-xs text-muted">
                Due {formatManilaDay(charge.due_date)} · {CHARGE_STATUS_LABELS[charge.status]}
                {charge.status === "partial" ? `: ${formatPesos(charge.paid_centavos)} paid, ${formatPesos(chargeBalance(charge))} left` : ""}
                {charge.status === "void" && charge.void_reason !== "" ? ` (${charge.void_reason})` : ""}
              </p>
            </div>
            <p className={`font-medium tabular-nums ${charge.status === "void" ? "line-through" : ""}`}>{formatPesos(charge.amount_centavos)}</p>
          </li>
        ))}
      </ul>
      <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
        <dt>Total charged, not counting void charges</dt>
        <dd className="text-right font-medium tabular-nums">{formatPesos(chargesTotal(charges))}</dd>
        <dt>Still to pay</dt>
        <dd className="text-right font-medium tabular-nums">{formatPesos(chargesOutstanding(charges))}</dd>
      </dl>
    </div>
  );
}
