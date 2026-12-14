import type { Tile } from "@/lib/kpi/charts";
import { cn } from "@/lib/utils";
import { ChangeBadge, Sparkline, StatusLabel, TargetMeter } from "./bits";

const sparkLabel = (t: Tile) => {
  const gaps = t.spark.filter((p) => p.value === null).length;
  return `${t.name}, last ${t.spark.length} weeks${gaps > 0 ? `, ${gaps} with no data` : ""}`;
};

/** One scorecard tile: the value, versus target, week-on-week change and a 12-week sparkline. */
export function ScoreTile({ tile, index }: { tile: Tile; index: number }) {
  return (
    <article
      className={cn("panel rise relative flex min-w-0 flex-col overflow-hidden p-4", tile.inAlarm && "border-bad/60 shadow-[inset_4px_0_0_var(--bad),0_0_36px_-12px_var(--bad)]")}
      style={{ animationDelay: `${index * 40}ms` }}
      aria-label={tile.name}
    >
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
        <h3 className="eyebrow min-w-0" title={tile.help ?? undefined}>
          {tile.name}
        </h3>
        {tile.inAlarm && (
          <a href="#alarms" className="num shrink-0 rounded bg-bad px-1.5 py-0.5 text-[0.625rem] font-bold uppercase tracking-wide text-destructive-foreground" title={tile.alarmText ?? undefined}>
            Alarm · {tile.streak} wk
          </a>
        )}
      </div>
      <p className={cn("num mt-2 text-[1.75rem] font-semibold leading-none sm:text-4xl xl:text-[2.5rem]", tile.missing && "text-faint")} title={tile.missing ? "No data for this week" : tile.valueFull}>
        {tile.valueText}
      </p>
      <div className="mt-2 min-h-5">
        <ChangeBadge change={tile.change} />
      </div>
      <div className="mt-3">
        <TargetMeter bar={tile.bar} />
        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5">
          <StatusLabel bar={tile.bar} missing={tile.missing} />
          <span className="num text-xs text-muted-foreground">{tile.bar ? tile.bar.label : tile.target !== null ? `target ${tile.direction === "down" ? "max " : ""}${tile.targetText}` : ""}</span>
        </div>
      </div>
      <div className="mt-3 border-t border-border pt-2">
        <Sparkline points={tile.spark} target={tile.target} label={sparkLabel(tile)} />
        <p className="mt-0.5 text-[0.625rem] uppercase tracking-wider text-faint">12 weeks</p>
      </div>
    </article>
  );
}

/** A compact tile for the ops strip: value, change and on or off target. */
export function OpsTile({ tile }: { tile: Tile }) {
  return (
    <article className={cn("rounded-md border border-border bg-background/60 p-3", tile.inAlarm && "border-bad/60 shadow-[inset_3px_0_0_var(--bad)]")} aria-label={tile.name}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="min-h-8 min-w-0 text-xs font-medium leading-4 text-muted-foreground" title={tile.help ?? undefined}>
          {tile.name}
        </h3>
        {tile.inAlarm && (
          <a href="#alarms" className="num shrink-0 rounded bg-bad px-1 text-[0.625rem] font-bold uppercase text-destructive-foreground" title={tile.alarmText ?? undefined}>
            Alarm
          </a>
        )}
      </div>
      <p className={cn("num mt-1 text-2xl font-semibold leading-tight", tile.missing && "text-faint")} title={tile.missing ? "No data for this week" : tile.valueFull}>
        {tile.valueText}
      </p>
      <div className="mt-1.5">
        <TargetMeter bar={tile.bar} compact />
      </div>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2">
        <StatusLabel bar={tile.bar} missing={tile.missing} />
        <ChangeBadge change={tile.change} suffix="" />
      </div>
      {tile.bar && <p className="num mt-0.5 text-[0.6875rem] text-faint">{tile.bar.label}</p>}
    </article>
  );
}
