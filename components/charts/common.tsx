"use client";

import { useEffect, useState } from "react";

/** True when the visitor asked for less motion: charts then draw without animating. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(true); // no animation until we know
  useEffect(() => {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setReduced(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return reduced;
}

export const AXIS_TICK = { fill: "var(--muted-foreground)", fontSize: 11 };
export const GRID = "var(--border)";

export function TooltipShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="max-w-64 rounded-md border border-border-strong bg-card-raised px-3 py-2 text-xs shadow-xl">
      <p className="mb-1 font-semibold text-foreground">{title}</p>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

export function TooltipRow({ label, value, swatch, strong }: { label: string; value: string; swatch?: string; strong?: boolean }) {
  return (
    <p className="flex items-baseline justify-between gap-4">
      <span className="flex items-center gap-1.5 text-muted-foreground">
        {swatch && <span aria-hidden className="inline-block size-2 rounded-[2px]" style={{ background: swatch }} />}
        {label}
      </span>
      <span className={`num ${strong ? "font-semibold text-foreground" : "text-foreground"}`}>{value}</span>
    </p>
  );
}

/** Scrolls sideways on a phone so 26 weeks stay readable. */
export function ChartScroll({ minWidth, height, children }: { minWidth: number; height: number; children: React.ReactNode }) {
  return (
    <div className="relative -mx-1 overflow-x-auto px-1 [scrollbar-width:thin]" tabIndex={0} role="group" aria-label="Chart, scrolls sideways">
      <div style={{ minWidth, height }}>{children}</div>
    </div>
  );
}
