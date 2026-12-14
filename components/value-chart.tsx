import { formatDate } from "@/lib/dates";
import type { ChartDay } from "@/lib/dashboard";
import { formatCentavos } from "@/lib/qty";

// Two series, fixed colours (checked for colour-blind separation), always
// named in the legend and listed in the table below: never colour alone.
const RECEIVED = "#257de0";
const USED = "#f47230";

/** Peso value received and used per day, as plain SVG. */
export function ValueChart({ days }: { days: ChartDay[] }) {
  const max = Math.max(1, ...days.flatMap((d) => [d.receivedCentavos, d.usedCentavos]));
  const W = 700;
  const H = 220;
  const top = 12;
  const bottom = 30;
  const left = 8;
  const plotH = H - top - bottom;
  const slot = (W - left * 2) / days.length;
  const bar = Math.min(34, slot / 2 - 8);
  const height = (value: number) => (value === 0 ? 0 : Math.max(2, (value / max) * plotH));
  const empty = days.every((d) => d.receivedCentavos === 0 && d.usedCentavos === 0);
  return (
    <figure>
      <figcaption className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="inline-block h-3 w-3 rounded-sm" style={{ background: RECEIVED }} />Received</span>
        <span className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="inline-block h-3 w-3 rounded-sm" style={{ background: USED }} />Used</span>
        <span className="text-muted-foreground">peso value per day · tallest bar {formatCentavos(max === 1 ? 0 : max)}</span>
      </figcaption>
      {empty ? (
        <p className="rounded-md border border-dashed border-border px-3 py-8 text-center text-sm text-muted-foreground">Nothing was received or used in the last 7 days.</p>
      ) : (
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Peso value received and used per day for the last 7 days. The figures are in the table below." className="h-auto w-full">
          {[0.5, 1].map((f) => (
            <line key={f} x1={left} x2={W - left} y1={top + plotH * (1 - f)} y2={top + plotH * (1 - f)} stroke="var(--border)" strokeDasharray="3 4" />
          ))}
          <line x1={left} x2={W - left} y1={top + plotH} y2={top + plotH} stroke="var(--input)" />
          {days.map((day, i) => {
            const cx = left + slot * i + slot / 2;
            const hr = height(day.receivedCentavos);
            const hu = height(day.usedCentavos);
            return (
              <g key={day.date}>
                <rect x={cx - bar - 1} y={top + plotH - hr} width={bar} height={hr} rx={3} fill={RECEIVED}>
                  <title>{`${formatDate(day.date)}: received ${formatCentavos(day.receivedCentavos)}`}</title>
                </rect>
                <rect x={cx + 1} y={top + plotH - hu} width={bar} height={hu} rx={3} fill={USED}>
                  <title>{`${formatDate(day.date)}: used ${formatCentavos(day.usedCentavos)}`}</title>
                </rect>
                <text x={cx} y={H - 10} textAnchor="middle" fontSize="12" fill="var(--muted-foreground)">{formatDate(day.date).replace(/ \d{4}$/, "")}</text>
              </g>
            );
          })}
        </svg>
      )}
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-primary underline underline-offset-2">Show the figures as a table</summary>
        <div className="relative mt-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs uppercase text-muted-foreground"><th className="py-1 pr-3">Day</th><th className="py-1 pr-3 text-right">Received</th><th className="py-1 text-right">Used</th></tr>
            </thead>
            <tbody>
              {days.map((d) => (
                <tr key={d.date} className="border-t border-border">
                  <td className="py-1 pr-3 whitespace-nowrap">{formatDate(d.date)}</td>
                  <td className="py-1 pr-3 text-right tabular">{formatCentavos(d.receivedCentavos)}</td>
                  <td className="py-1 text-right tabular">{formatCentavos(d.usedCentavos)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
