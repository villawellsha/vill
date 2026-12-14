"use client";

import { Bar, Cell, ComposedChart, LabelList, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { AlarmPoint } from "@/lib/kpi/charts";
import { TooltipRow, TooltipShell, useReducedMotion } from "./common";

function AlarmTooltip({ active, payload, targetLabel }: { active?: boolean; payload?: { payload: AlarmPoint }[]; targetLabel: string }) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <TooltipShell title={`Week of ${p.label}`}>
      {p.value === null ? <p className="text-warn">◌ No data</p> : <TooltipRow label="Value" value={p.valueText} strong />}
      <TooltipRow label={targetLabel} value={p.targetText} />
      {p.breach !== null && <p className={p.breach ? "text-bad" : "text-good"}>{p.breach ? "✕ Off target" : "✓ On target"}</p>}
    </TooltipShell>
  );
}

/** The breaching weeks against target: red bars are breaches, the dashed line is the target. */
export function AlarmChart({ points, targetLabel }: { points: AlarmPoint[]; targetLabel: string }) {
  const reduced = useReducedMotion();
  return (
    <div className="h-28">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={points} margin={{ top: 16, right: 2, bottom: 0, left: 2 }} barCategoryGap="18%">
          <XAxis dataKey="label" tick={{ fill: "var(--muted-foreground)", fontSize: 10 }} tickLine={false} axisLine={{ stroke: "var(--border-strong)" }} interval={0} tickMargin={4} height={20} />
          <YAxis hide domain={[0, "auto"]} />
          <Tooltip content={<AlarmTooltip targetLabel={targetLabel} />} cursor={{ fill: "var(--foreground)", opacity: 0.06 }} isAnimationActive={false} />
          <Bar dataKey="value" radius={[2, 2, 0, 0]} isAnimationActive={!reduced} animationDuration={400} minPointSize={2}>
            {points.map((p) => (
              <Cell key={p.week} fill={p.breach ? "var(--bad)" : "var(--muted-foreground)"} fillOpacity={p.breach ? 1 : 0.45} />
            ))}
            <LabelList dataKey="valueText" position="top" fill="var(--foreground)" fontSize={10} className="num" />
          </Bar>
          <Line dataKey="target" type="step" stroke="var(--foreground)" strokeWidth={1.5} strokeDasharray="4 3" dot={false} activeDot={false} connectNulls={false} isAnimationActive={false} />
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}
