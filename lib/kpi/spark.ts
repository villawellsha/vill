import type { SparkPoint } from "./charts";
import type { Value } from "./types";

// Geometry for the tile sparklines: where each point sits in a w × h box.
// A missing week breaks the line; it is never drawn at zero.

export type SparkGeometry = {
  /** One SVG path per unbroken run of weeks with values. */
  segments: string[];
  /** Weeks with a value but no neighbour on either side: drawn as dots, since a line needs two points. */
  dots: { x: number; y: number }[];
  /** The newest point, when the newest week has a value. */
  last: { x: number; y: number } | null;
  /** X positions of weeks with no value. */
  gaps: number[];
  /** Y of the target line, when there is a target. */
  targetY: number | null;
};

const round = (n: number) => Math.round(n * 10) / 10;

export function sparkGeometry(points: SparkPoint[], target: Value, width: number, height: number, pad = 3): SparkGeometry {
  const values = points.map((p) => p.value).filter((v): v is number => v !== null);
  const all = target === null ? values : [...values, target];
  const lo = all.length > 0 ? Math.min(...all) : 0;
  const hi = all.length > 0 ? Math.max(...all) : 1;
  const span = hi - lo || 1;
  const x = (i: number) => round(points.length > 1 ? pad + (i * (width - pad * 2)) / (points.length - 1) : width / 2);
  const y = (v: number) => round(hi === lo ? height / 2 : pad + (1 - (v - lo) / span) * (height - pad * 2));

  const segments: string[] = [];
  const dots: SparkGeometry["dots"] = [];
  const gaps: number[] = [];
  let run: { x: number; y: number }[] = [];
  const flush = () => {
    if (run.length === 1) dots.push(run[0]);
    else if (run.length > 1) segments.push(run.map((p, i) => `${i === 0 ? "M" : "L"}${p.x} ${p.y}`).join(" "));
    run = [];
  };
  points.forEach((p, i) => {
    if (p.value === null) {
      gaps.push(x(i));
      flush();
    } else run.push({ x: x(i), y: y(p.value) });
  });
  flush();

  const lastPoint = points[points.length - 1];
  return {
    segments,
    dots,
    last: lastPoint && lastPoint.value !== null ? { x: x(points.length - 1), y: y(lastPoint.value) } : null,
    gaps,
    targetY: target === null || values.length === 0 ? null : y(target),
  };
}
