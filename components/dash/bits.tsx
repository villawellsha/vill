import Link from "next/link";
import type { Change, TargetBar } from "@/lib/kpi/series";
import { sparkGeometry } from "@/lib/kpi/spark";
import type { SparkPoint } from "@/lib/kpi/charts";
import type { Value } from "@/lib/kpi/types";
import { cn } from "@/lib/utils";

const TONE: Record<Change["tone"], string> = { good: "text-good", bad: "text-bad", neutral: "text-muted-foreground" };
const ARROW: Record<Change["arrow"], string> = { up: "▲", down: "▼", flat: "■" };
const MOVED: Record<Change["arrow"], string> = { up: "up", down: "down", flat: "unchanged" };
const MEANS: Record<Change["tone"], string> = { good: "better", bad: "worse", neutral: "about the same" };

/** The arrow shows which way the number moved; the colour shows whether that is good. */
export function ChangeBadge({ change, className, suffix = "vs last week" }: { change: Change | null; className?: string; suffix?: string }) {
  if (!change) {
    return (
      <span className={cn("num text-xs text-faint", className)} title="No figure for this week or the week before">
        — <span className="font-sans">{suffix}</span>
      </span>
    );
  }
  return (
    <span className={cn("num inline-flex items-baseline gap-1 text-xs font-medium", TONE[change.tone], className)}>
      <span aria-hidden className="text-[0.625rem]">
        {ARROW[change.arrow]}
      </span>
      <span className="sr-only">
        {MOVED[change.arrow]}, {MEANS[change.tone]}:
      </span>
      {change.label}
      {suffix && <span className="font-sans font-normal text-faint">{suffix}</span>}
    </span>
  );
}

/** Value against target. The tick marks the target; colour says on or off target, and so does the label. */
export function TargetMeter({ bar, compact = false }: { bar: TargetBar | null; compact?: boolean }) {
  if (!bar) {
    return <div className={cn("h-1.5 rounded-full bg-secondary", compact && "h-1")} aria-hidden />;
  }
  return (
    <div className={cn("relative h-1.5 rounded-full bg-secondary", compact && "h-1")} role="img" aria-label={`${bar.label}: ${bar.onTarget ? "on target" : "off target"}`}>
      <div className={cn("h-full rounded-full", bar.onTarget ? "bg-good" : "bg-bad")} style={{ width: `${Math.max(bar.fill * 100, 2)}%` }} />
      <div className="absolute -top-1 h-[calc(100%+0.5rem)] w-0.5 -translate-x-1/2 rounded-full bg-foreground" style={{ left: `${Math.min(Math.max(bar.mark * 100, 1), 99)}%` }} />
    </div>
  );
}

export function StatusLabel({ bar, missing }: { bar: TargetBar | null; missing: boolean }) {
  if (missing) return <span className="text-xs font-medium text-warn">◌ No data</span>;
  if (!bar) return <span className="text-xs text-faint">No target set</span>;
  return bar.onTarget ? <span className="text-xs font-medium text-good">✓ On target</span> : <span className="text-xs font-medium text-bad">✕ Off target</span>;
}

/** Twelve weeks at a glance. Missing weeks are gaps with an amber tick, never a dip to zero. */
export function Sparkline({ points, target, width = 200, height = 40, label }: { points: SparkPoint[]; target: Value; width?: number; height?: number; label: string }) {
  const g = sparkGeometry(points, target, width, height, 4);
  const empty = g.segments.length === 0 && g.dots.length === 0;
  return (
    <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="h-10 w-full overflow-visible" role="img" aria-label={label}>
      {g.targetY !== null && <line x1={0} x2={width} y1={g.targetY} y2={g.targetY} stroke="var(--faint)" strokeWidth={1} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />}
      {g.segments.map((d) => (
        <path key={d} d={d} fill="none" stroke="var(--data)" strokeWidth={1.75} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      ))}
      {g.dots.map((p) => (
        <circle key={`${p.x}`} cx={p.x} cy={p.y} r={2} fill="var(--data)" />
      ))}
      {!empty && g.gaps.map((x) => <line key={x} x1={x} x2={x} y1={height - 5} y2={height} stroke="var(--warn)" strokeWidth={2} vectorEffect="non-scaling-stroke" />)}
      {g.last && <circle cx={g.last.x} cy={g.last.y} r={3} fill="var(--data)" stroke="var(--card)" strokeWidth={1.5} />}
    </svg>
  );
}

/** What a panel says when it has nothing to draw. */
export function EmptyPanel({ title, children, canEnter }: { title: string; children: React.ReactNode; canEnter: boolean }) {
  return (
    <div className="flex h-full min-h-40 flex-col items-center justify-center gap-2 rounded-md border border-dashed border-border-strong px-4 py-8 text-center">
      <p className="text-sm font-medium">{title}</p>
      <p className="max-w-sm text-sm text-muted-foreground">{children}</p>
      {canEnter ? (
        <Link href="/entry" className="mt-1 text-sm text-primary underline underline-offset-4 hover:no-underline">
          Enter a week
        </Link>
      ) : (
        <p className="text-xs text-faint">The owner enters the figures.</p>
      )}
    </div>
  );
}

export function Panel({ id, title, aside, children, className }: { id?: string; title: string; aside?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return (
    <section id={id} className={cn("panel rise flex min-w-0 scroll-mt-20 flex-col p-4", className)} aria-labelledby={id ? `${id}-title` : undefined}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 id={id ? `${id}-title` : undefined} className="eyebrow">
          {title}
        </h2>
        {aside}
      </div>
      <div className="min-w-0 flex-1">{children}</div>
    </section>
  );
}
