import { AlarmChart } from "@/components/charts/alarm-chart";
import type { Alarm, Notice } from "@/lib/kpi/alarms";
import type { AlarmPoint } from "@/lib/kpi/charts";

export type AlarmCard = { alarm: Alarm; points: AlarmPoint[] };

/** One red card per metric in alarm, then the amber "no data" notices. A calm state when there is nothing. */
export function AlarmsPanel({ cards, notices }: { cards: AlarmCard[]; notices: Notice[] }) {
  return (
    <div className="space-y-3">
      {cards.length === 0 && (
        <div className="flex items-center gap-3 rounded-md border border-good/30 bg-good-soft px-4 py-5">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full border border-good/50 text-lg text-good">
            ✓
          </span>
          <div>
            <p className="font-semibold">All clear</p>
            <p className="text-sm text-muted-foreground">No metric has been off target long enough to raise an alarm.</p>
          </div>
        </div>
      )}
      {cards.map(({ alarm, points }) => (
        <article key={alarm.metric.key} className="rounded-md border border-bad/50 bg-bad-soft p-3 shadow-[inset_3px_0_0_var(--bad)]">
          <div className="flex items-start justify-between gap-2">
            <h3 className="font-semibold leading-snug">
              <span aria-hidden className="mr-1.5 text-bad">
                ▲
              </span>
              {alarm.text}
            </h3>
            {alarm.isNew && <span className="shrink-0 rounded bg-bad px-1.5 py-0.5 text-[0.625rem] font-bold uppercase tracking-wide text-destructive-foreground">New</span>}
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            Streak: <span className="num font-semibold text-foreground">{alarm.streak}</span> weeks in a row off target. Alarm set at <span className="num">{alarm.metric.alarm_weeks}</span>.
          </p>
          <div className="mt-2">
            <AlarmChart points={points} targetLabel={alarm.metric.direction === "up" ? "Target" : "Limit"} />
          </div>
          <p className="mt-1 text-[0.6875rem] text-muted-foreground">
            <span aria-hidden className="mr-1 inline-block size-2 rounded-[2px] bg-bad align-middle" />
            off-target week
            <span aria-hidden className="ml-3 mr-1 inline-block w-3 border-t-2 border-dashed border-foreground align-middle" />
            {alarm.metric.direction === "up" ? "target" : "limit"}
          </p>
        </article>
      ))}
      {notices.length > 0 && (
        <ul className="space-y-1.5" aria-label="Missing data">
          {notices.map((n) => (
            <li key={n.metric.key} className="flex items-start gap-2 rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-sm">
              <span aria-hidden className="text-warn">
                ◌
              </span>
              {n.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
