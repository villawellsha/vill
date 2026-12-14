"use client";

import { useState } from "react";
import { Bar, CartesianGrid, Cell, ComposedChart, Line, ReferenceDot, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { RevenuePoint } from "@/lib/kpi/charts";
import { formatCompact } from "@/lib/kpi/format";
import { cn } from "@/lib/utils";
import { AXIS_TICK, ChartScroll, GRID, TooltipRow, TooltipShell, useReducedMotion } from "./common";

type Mode = "weekly" | "monthly";

const TONE = { good: "text-good", bad: "text-bad", neutral: "text-muted-foreground" } as const;

function RevenueTooltip({ active, payload }: { active?: boolean; payload?: { payload: RevenuePoint }[] }) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <TooltipShell title={p.title}>
      {p.value === null ? <p className="font-medium text-warn">◌ No data</p> : <TooltipRow label="Revenue" value={p.valueText} strong />}
      <TooltipRow label="Target" value={p.targetText} />
      {p.onTarget !== null && <p className={p.onTarget ? "text-good" : "text-bad"}>{p.onTarget ? "✓ On target" : "✕ Below target"}</p>}
      {p.changeText && p.changeTone && (
        <p className="flex justify-between gap-4">
          <span className="text-muted-foreground">vs week before</span>
          <span className={cn("num", TONE[p.changeTone])}>{p.changeText}</span>
        </p>
      )}
      {p.coverage && <p className="text-muted-foreground">{p.partial ? `Partial: ${p.coverage}` : p.coverage}</p>}
      {p.note && <p className="mt-1 border-t border-border pt-1 text-foreground">Note: {p.note}</p>}
    </TooltipShell>
  );
}

/** Draws a dot above the bars of weeks that carry an owner's note. */
function NoteDot(props: { x?: number | string; y?: number | string; width?: number | string; index?: number; points: RevenuePoint[] }) {
  const point = props.index === undefined ? undefined : props.points[props.index];
  if (!point?.note || point.value === null) return null;
  const cx = Number(props.x) + Number(props.width) / 2;
  return <circle cx={cx} cy={Number(props.y) - 9} r={3.5} fill="var(--foreground)" stroke="var(--card)" strokeWidth={1.5} />;
}

/**
 * Weekly bars for 26 weeks against the target line (which follows per-week
 * overrides), or monthly sums. Bars are tinted by on or off target; a week with
 * no value is a gap with an amber marker. All numbers arrive ready to draw.
 */
export function RevenueChart({ weekly, monthly }: { weekly: RevenuePoint[]; monthly: RevenuePoint[] }) {
  const [mode, setMode] = useState<Mode>("weekly");
  const reduced = useReducedMotion();
  const points = mode === "weekly" ? weekly : monthly;
  const notes = weekly.filter((p) => p.note);

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legend">
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-[2px] bg-good" /> On target
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-[2px] bg-bad" /> Below target
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="w-4 border-t-2 border-dashed border-foreground" /> Target
          </li>
          <li className="flex items-center gap-1.5">
            <span aria-hidden className="size-2 rounded-full bg-warn" /> No data
          </li>
          {mode === "weekly" ? (
            <li className="flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-full bg-foreground" /> Owner&apos;s note
            </li>
          ) : (
            <li className="flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-[2px] bg-muted-foreground/40" /> Lighter = partial month
            </li>
          )}
        </ul>
        <div role="group" aria-label="Group revenue by" className="flex rounded-md border border-border-strong p-0.5 text-xs">
          {(["weekly", "monthly"] as const).map((m) => (
            <button
              key={m}
              type="button"
              aria-pressed={mode === m}
              onClick={() => setMode(m)}
              className={cn("h-7 rounded px-2.5 font-medium capitalize", mode === m ? "bg-secondary text-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {m}
            </button>
          ))}
        </div>
      </div>

      <ChartScroll minWidth={mode === "weekly" ? 680 : 320} height={280}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={points} margin={{ top: 18, right: 8, bottom: 0, left: 0 }} barCategoryGap={mode === "weekly" ? "22%" : "30%"} accessibilityLayer>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: GRID }} interval={mode === "weekly" ? 2 : 0} tickMargin={6} />
            <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={48} tickFormatter={(v: number) => formatCompact("peso", v)} tickCount={5} />
            <Tooltip content={<RevenueTooltip />} cursor={{ fill: "var(--foreground)", opacity: 0.06 }} isAnimationActive={false} />
            <Bar dataKey="value" radius={[3, 3, 0, 0]} isAnimationActive={!reduced} animationDuration={500} label={mode === "weekly" ? <NoteDot points={points} /> : undefined}>
              {points.map((p) => (
                <Cell key={p.key} fill={p.onTarget === false ? "var(--bad)" : p.onTarget === true ? "var(--good)" : "var(--data)"} fillOpacity={p.partial ? 0.3 : p.isRef ? 1 : 0.5} />
              ))}
            </Bar>
            <Line dataKey="target" type="step" stroke="var(--foreground)" strokeWidth={1.5} strokeDasharray="5 4" dot={false} activeDot={false} connectNulls={false} isAnimationActive={false} />
            {points
              .filter((p) => p.value === null)
              .map((p) => (
                <ReferenceDot key={p.key} x={p.label} y={0} r={4} fill="var(--warn)" stroke="var(--card)" strokeWidth={1.5} ifOverflow="extendDomain" />
              ))}
          </ComposedChart>
        </ResponsiveContainer>
      </ChartScroll>

      {mode === "weekly" && notes.length > 0 && (
        <ul className="mt-3 space-y-1 border-t border-border pt-2 text-xs text-muted-foreground" aria-label="Owner's notes in these weeks">
          {notes.map((p) => (
            <li key={p.key} className="flex gap-2">
              <span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-foreground" />
              <span>
                <span className="num text-foreground">{p.label}</span> {p.note}
              </span>
            </li>
          ))}
        </ul>
      )}
      {mode === "monthly" && (
        <p className="mt-3 border-t border-border pt-2 text-xs text-muted-foreground">
          {points
            .filter((p) => p.partial)
            .map((p) => `${p.title}: ${p.coverage}`)
            .join(" · ") || "Every month shown is complete."}
        </p>
      )}
    </div>
  );
}
