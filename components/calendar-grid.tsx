// The month grid shared by the availability page (links) and the booking form
// (buttons). Each state has its own mark and word: never colour alone.
import * as React from "react";
import type { DayState } from "@/lib/availability";
import { monthDates, weekday } from "@/lib/dates";
import { cn } from "@/lib/utils";

export const STATE_WORDS: Record<DayState, string> = {
  open: "Open",
  some: "Some packages taken",
  full: "Fully booked",
  closed: "Not bookable online",
};

export function StateMark({ state, className }: { state: DayState; className?: string }) {
  const common = { width: 14, height: 14, viewBox: "0 0 14 14", "aria-hidden": true, className } as const;
  if (state === "open") return (<svg {...common}><circle cx="7" cy="7" r="5" fill="currentColor" /></svg>);
  if (state === "some") return (<svg {...common}><circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M7 2.5a4.5 4.5 0 010 9z" fill="currentColor" /></svg>);
  if (state === "full") return (<svg {...common}><path d="M3 3l8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>);
  return (<svg {...common}><path d="M4 7h6" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" /></svg>);
}

const TONE: Record<DayState, string> = {
  open: "border-ok/30 bg-ok-soft text-ok",
  some: "border-warn/30 bg-warn-soft text-warn",
  full: "border-bad/25 bg-bad-soft text-bad",
  closed: "border-transparent bg-transparent text-muted-foreground/70",
};

export function dayCellClass(state: DayState, selected: boolean): string {
  return cn(
    "flex aspect-square min-h-11 w-full flex-col items-center justify-center gap-0.5 rounded-lg border text-sm font-semibold tabular md:aspect-auto md:h-16",
    TONE[state],
    selected && "ring-2 ring-foreground ring-offset-2 ring-offset-background",
  );
}

export function DayInner({ date, state }: { date: string; state: DayState }) {
  return (
    <>
      <span className="text-foreground">{Number(date.slice(8))}</span>
      <StateMark state={state} />
    </>
  );
}

export function CalendarGrid({ month, renderDay }: { month: string; renderDay: (date: string) => React.ReactNode }) {
  const dates = monthDates(month);
  const blanks = weekday(dates[0]);
  return (
    <div>
      <div className="grid grid-cols-7 gap-1 text-center text-xs font-semibold text-muted-foreground" aria-hidden="true">
        {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => (<span key={d} className="py-1">{d}</span>))}
      </div>
      <ul className="mt-1 grid grid-cols-7 gap-1">
        {Array.from({ length: blanks }, (_, i) => (<li key={`b${i}`} aria-hidden="true" />))}
        {dates.map((date) => (<li key={date}>{renderDay(date)}</li>))}
      </ul>
    </div>
  );
}

export function CalendarLegend({ single = false }: { single?: boolean }) {
  const items: [DayState, string][] = [
    ["open", "Open"],
    ["some", single ? "Some slots taken" : "Some packages taken"],
    ["full", "Fully booked"],
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-2 text-xs">
      {items.map(([state, label]) => (
        <li key={state} className={cn("inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-semibold", TONE[state])}>
          <StateMark state={state} /> <span className="text-foreground">{label}</span>
        </li>
      ))}
    </ul>
  );
}
