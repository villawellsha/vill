import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { requireOwnerPage } from "@/lib/auth";
import { DERIVED } from "@/lib/kpi/derived";
import { formatTarget } from "@/lib/kpi/format";
import { CATEGORIES, CATEGORY_LABEL, type Metric } from "@/lib/kpi/types";
import { weekRangeLabel } from "@/lib/kpi/weeks";
import { pageData } from "@/lib/page-data";
import { cn } from "@/lib/utils";
import { DeleteMetricForm, EditMetricForm, NewMetricForm, Overrides } from "./metric-forms";

export const metadata: Metadata = { title: "Metrics" };
export const dynamic = "force-dynamic";

const UNIT_HINT = { peso: " (₱)", percent: " (%)", count: "" } as const;
const PLACE = { scorecard: "Scorecard", ops: "Ops strip", none: "Not shown" } as const;

function Chip({ children, tone }: { children: React.ReactNode; tone?: "warn" }) {
  return <span className={cn("rounded border px-1.5 py-0.5 text-[0.6875rem]", tone === "warn" ? "border-warn/50 text-warn" : "border-border-strong text-muted-foreground")}>{children}</span>;
}

export default async function MetricsPage() {
  await requireOwnerPage();
  const { ds } = await pageData();
  const weeksOfData = (m: Metric) => ds.values.get(m.key)?.size ?? 0;

  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        eyebrow="Metrics"
        title="What is measured, and what counts as good"
        description="Set each metric's target and how many off-target weeks in a row raise an alarm. Per-week overrides set a different bar for single weeks, such as a higher revenue target in a peak week."
      />

      <details className="panel mb-6 p-4">
        <summary className="cursor-pointer text-sm font-semibold">Add a metric</summary>
        <div className="mt-4">
          <NewMetricForm />
        </div>
      </details>

      {CATEGORIES.map((category) => {
        const metrics = ds.metrics.filter((m) => m.category === category);
        if (metrics.length === 0) return null;
        return (
          <section key={category} className="mb-6" aria-labelledby={`cat-${category}`}>
            <h2 id={`cat-${category}`} className="eyebrow mb-2">
              {CATEGORY_LABEL[category]}
            </h2>
            <div className="space-y-2">
              {metrics.map((m) => {
                const overrides = [...(ds.overrides.get(m.key) ?? new Map<string, number>())].sort(([a], [b]) => (a < b ? 1 : -1)).map(([week, target]) => ({ week, label: weekRangeLabel(week), target }));
                const used = weeksOfData(m);
                return (
                  <details key={m.id} className={cn("panel group", !m.active && "opacity-70")}>
                    <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3 [&::-webkit-details-marker]:hidden">
                      <span aria-hidden className="text-xs text-muted-foreground transition-transform group-open:rotate-90">
                        ▶
                      </span>
                      <span className="font-medium">{m.name}</span>
                      <code className="num text-xs text-muted-foreground">{m.key}</code>
                      <span className="ml-auto flex flex-wrap items-center gap-1.5">
                        {!m.active && <Chip tone="warn">Archived</Chip>}
                        {m.kind === "derived" && <Chip>Calculated</Chip>}
                        <Chip>{PLACE[m.placement]}</Chip>
                        <Chip>{m.direction === "up" ? "Higher is better" : "Lower is better"}</Chip>
                        <Chip>
                          Target <span className="num text-foreground">{m.target === null ? "none" : `${m.direction === "down" ? "max " : ""}${formatTarget(m.unit, m.target)}`}</span>
                        </Chip>
                        <Chip>
                          Alarm <span className="num text-foreground">{m.alarm_weeks === null ? "off" : `${m.alarm_weeks} wk`}</span>
                        </Chip>
                      </span>
                    </summary>
                    <div className="space-y-5 border-t border-border p-4">
                      {m.kind === "derived" && (
                        <p className="rounded-md border border-border bg-background px-3 py-2 text-sm text-muted-foreground">
                          Calculated: <span className="text-foreground">{DERIVED[m.key]?.formula}</span>. Only its name, target, alarm and placement can be changed.
                        </p>
                      )}
                      <EditMetricForm metric={m} />
                      <div>
                        <h3 className="mb-2 text-sm font-semibold">Per-week target overrides</h3>
                        <Overrides metric={m} rows={overrides} unitHint={UNIT_HINT[m.unit]} />
                      </div>
                      {m.kind === "entered" && !m.system && (
                        <div className="border-t border-border pt-4">
                          {used > 0 ? (
                            <p className="text-sm text-muted-foreground">
                              This metric has <span className="num text-foreground">{used}</span> week{used === 1 ? "" : "s"} of data, so it cannot be deleted. Untick Active to archive it; the history is kept.
                            </p>
                          ) : (
                            <DeleteMetricForm metric={m} />
                          )}
                        </div>
                      )}
                    </div>
                  </details>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
