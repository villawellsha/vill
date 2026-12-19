import { costLines } from "@/lib/listings/present";
import type { MoveInCost } from "@/lib/supabase/database.types";

/** Rule 44. The figures are computed by the database (rentals.move_in_cost) and only printed here. */
export function CostBreakdown({ cost }: { cost: MoveInCost | null }) {
  if (!cost) {
    return <p className="text-sm text-muted">The move-in cost could not be worked out for this place. Ask the office.</p>;
  }
  const { reserve, lines } = costLines(cost);
  return (
    <div className="space-y-3">
      {reserve ? (
        <div className="rounded-md border border-line bg-wash p-3">
          <div className="flex items-baseline justify-between gap-4">
            <span className="font-medium">{reserve.label}</span>
            <span className="shrink-0 font-medium tabular-nums">{reserve.amount}</span>
          </div>
          <p className="mt-1 text-xs text-muted">{reserve.note}</p>
        </div>
      ) : null}
      <dl className="divide-y divide-line text-sm">
        {lines.map((line) => (
          <div key={line.label} className={`flex items-baseline justify-between gap-4 py-2 ${line.strong ? "font-medium" : ""}`}>
            <dt>
              {line.label}
              {line.note ? <span className="ml-1 font-normal text-muted">({line.note})</span> : null}
            </dt>
            <dd className="shrink-0 tabular-nums">{line.amount}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted">Figures are for a full first month.</p>
    </div>
  );
}
