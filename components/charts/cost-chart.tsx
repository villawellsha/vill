"use client";

import { Area, CartesianGrid, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { CostPoint, CostStack } from "@/lib/kpi/charts";
import { formatCompact } from "@/lib/kpi/format";
import { AXIS_TICK, ChartScroll, GRID, TooltipRow, TooltipShell, useReducedMotion } from "./common";

// One hue, light to dark: the bands are parts of one thing (cost), not statuses.
const BANDS = ["#2f5f8a", "#3f7cb0", "#5b9bd0", "#86b9e3", "#b4d5f0", "#d6e8f7"];
const band = (i: number) => BANDS[Math.min(i, BANDS.length - 1)];

function CostTooltip({ active, payload, series }: { active?: boolean; payload?: { payload: CostPoint }[]; series: CostStack["series"] }) {
  const p = active ? payload?.[0]?.payload : undefined;
  if (!p) return null;
  return (
    <TooltipShell title={p.title}>
      <TooltipRow label="Revenue" value={p.revenueText} swatch="var(--foreground)" strong />
      {[...series].reverse().map((s) => (
        <TooltipRow key={s.key} label={s.name} value={p.costTexts[s.key]} swatch={band(series.indexOf(s))} />
      ))}
      <div className="mt-1 border-t border-border pt-1">
        <TooltipRow label="All costs" value={p.totalText} />
        <TooltipRow label="Surplus" value={p.surplusText} strong />
        {p.surplus === null && <p className="text-warn">◌ Some figures are missing this week</p>}
      </div>
    </TooltipShell>
  );
}

/** Stacked areas for every cost metric with revenue as a line over them. The space between is the week's surplus. */
export function CostChart({ stack }: { stack: CostStack }) {
  const reduced = useReducedMotion();
  return (
    <div>
      <ul className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Legend">
        <li className="flex items-center gap-1.5">
          <span aria-hidden className="w-4 border-t-2 border-foreground" /> Revenue
        </li>
        {stack.series.map((s, i) => (
          <li key={s.key} className="flex items-center gap-1.5">
            <span aria-hidden className="size-2.5 rounded-[2px]" style={{ background: band(i) }} /> {s.name}
          </li>
        ))}
        <li className="text-faint">Space between the line and the stack = surplus</li>
      </ul>
      <ChartScroll minWidth={680} height={280}>
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={stack.points} margin={{ top: 12, right: 8, bottom: 0, left: 0 }} accessibilityLayer>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="label" tick={AXIS_TICK} tickLine={false} axisLine={{ stroke: GRID }} interval={2} tickMargin={6} />
            <YAxis tick={AXIS_TICK} tickLine={false} axisLine={false} width={48} tickFormatter={(v: number) => formatCompact("peso", v)} tickCount={5} />
            <Tooltip content={<CostTooltip series={stack.series} />} cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }} isAnimationActive={false} />
            {stack.series.map((s, i) => (
              <Area
                key={s.key}
                name={s.name}
                dataKey={(d: CostPoint) => d.costs[s.key]}
                stackId="costs"
                type="linear"
                stroke="var(--card)"
                strokeWidth={1.5}
                fill={band(i)}
                fillOpacity={0.92}
                connectNulls={false}
                isAnimationActive={!reduced}
                animationDuration={500}
                activeDot={false}
              />
            ))}
            <Line name="Revenue" dataKey="revenue" type="linear" stroke="var(--foreground)" strokeWidth={2} dot={false} activeDot={{ r: 4, fill: "var(--foreground)", stroke: "var(--card)", strokeWidth: 2 }} connectNulls={false} isAnimationActive={!reduced} animationDuration={500} />
          </ComposedChart>
        </ResponsiveContainer>
      </ChartScroll>
    </div>
  );
}
