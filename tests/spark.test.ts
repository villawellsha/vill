import { describe, expect, it } from "vitest";
import { sparkGeometry } from "@/lib/kpi/spark";

const pts = (values: (number | null)[]) => values.map((value, i) => ({ week: `w${i}`, value }));

describe("sparkline geometry", () => {
  it("breaks the line at a missing week instead of drawing it at zero", () => {
    const g = sparkGeometry(pts([10, 20, null, 30, 40]), null, 100, 30);
    expect(g.segments).toHaveLength(2);
    expect(g.gaps).toHaveLength(1);
    expect(g.dots).toHaveLength(0);
    // Two points per segment: no path runs through the gap.
    for (const d of g.segments) expect(d.match(/[ML]/g)).toHaveLength(2);
  });

  it("draws a lone week as a dot", () => {
    const g = sparkGeometry(pts([null, 20, null, 30, 40]), null, 100, 30);
    expect(g.dots).toHaveLength(1);
    expect(g.segments).toHaveLength(1);
    expect(g.gaps).toHaveLength(2);
  });

  it("draws nothing for an empty series: no flat line", () => {
    const g = sparkGeometry(pts([null, null, null]), 50, 100, 30);
    expect(g).toMatchObject({ segments: [], dots: [], last: null, targetY: null });
    expect(g.gaps).toHaveLength(3);
  });

  it("has no end marker when the newest week is missing", () => {
    expect(sparkGeometry(pts([1, 2, null]), null, 100, 30).last).toBeNull();
    expect(sparkGeometry(pts([1, 2, 3]), null, 100, 30).last).not.toBeNull();
  });

  it("puts higher values higher up, and the target on the same scale", () => {
    const g = sparkGeometry(pts([0, 100]), 50, 100, 30, 0);
    expect(g.segments[0]).toBe("M0 30 L100 0");
    expect(g.targetY).toBe(15);
  });
});
