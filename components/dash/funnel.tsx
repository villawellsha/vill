import type { Funnel } from "@/lib/kpi/charts";

/** Enquiries → reservations → confirmed for the month, with the conversion between each stage and overall. */
export function FunnelView({ funnel }: { funnel: Funnel }) {
  return (
    <div>
      <ol className="space-y-1">
        {funnel.stages.map((stage, i) => (
          <li key={stage.key}>
            {i > 0 && (
              <p className="num my-1 flex items-center gap-2 pl-1 text-xs text-muted-foreground">
                <span aria-hidden>↓</span>
                <span className="font-semibold text-foreground">{funnel.steps[i - 1].pctText}</span>
                <span className="font-sans">of {funnel.stages[i - 1].name.toLowerCase()}</span>
              </p>
            )}
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="text-muted-foreground">{stage.name}</span>
              <span className={`num text-xl font-semibold ${stage.value === null ? "text-faint" : ""}`}>{stage.valueText}</span>
            </div>
            <div className="mt-1 h-3 rounded-sm bg-secondary">
              {stage.share !== null ? (
                <div className="h-full rounded-sm bg-data" style={{ width: `${Math.max(stage.share * 100, 1.5)}%`, opacity: 1 - i * 0.22 }} />
              ) : (
                <div className="h-full rounded-sm border border-dashed border-warn/60" title="No data" />
              )}
            </div>
            {stage.value === null && <p className="mt-0.5 text-xs text-warn">◌ No data this month</p>}
          </li>
        ))}
      </ol>
      <div className="mt-4 flex items-baseline justify-between gap-3 border-t border-border pt-3">
        <span className="text-sm text-muted-foreground">Enquiry to confirmed, overall</span>
        <span className={`num text-2xl font-semibold ${funnel.overall === null ? "text-faint" : ""}`}>{funnel.overallText}</span>
      </div>
    </div>
  );
}
