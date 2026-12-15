import Link from "next/link";
import { CostChart } from "@/components/charts/cost-chart";
import { RevenueChart } from "@/components/charts/revenue-chart";
import { AlarmsPanel } from "@/components/dash/alarms-panel";
import { EmptyPanel, Panel } from "@/components/dash/bits";
import { FunnelView } from "@/components/dash/funnel";
import { OpsTile, ScoreTile } from "@/components/dash/tiles";
import { WeekSelect } from "@/components/week-select";
import { requireSession } from "@/lib/auth";
import { BRAND } from "@/lib/brand";
import { activeAlarms, missingNotices } from "@/lib/kpi/alarms";
import { alarmChart, costStack, funnel, opsStrip, revenueMonthly, revenueWeekly, scorecard } from "@/lib/kpi/charts";
import { verdict } from "@/lib/kpi/review";
import { referenceWeek } from "@/lib/kpi/series";
import { weekRangeLabel } from "@/lib/kpi/weeks";
import { dashboardWeeks, firstParam, pageData } from "@/lib/page-data";
import { catchUpPull } from "@/lib/pull-lazy";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

const VERDICT_STYLE = {
  good: "border-good/50 bg-good-soft text-good",
  bad: "border-bad/60 bg-bad-soft text-bad",
  warn: "border-warn/50 bg-warn-soft text-warn",
} as const;
const VERDICT_ICON = { good: "✓", bad: "▲", warn: "◌" } as const;

export default async function DashboardPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const role = await requireSession();
  const owner = role === "owner";
  // SPEC-07: a Monday pull that was missed runs after this response. Does nothing when no system is linked.
  if (owner) await catchUpPull();
  const { ds, currentWeek } = await pageData();
  const week = referenceWeek(ds, currentWeek, firstParam((await searchParams).week));

  // Nothing entered yet: every panel explains what will appear.
  if (!week) {
    const panels: [string, string][] = [
      ["Scorecard", "Booking revenue, gross margin, cash collected, new enquiries and conversion for the week, each against its target."],
      ["Alarms", "Metrics that have been off target for several weeks in a row."],
      ["Revenue", "Weekly revenue for 26 weeks against the target line."],
      ["Costs against revenue", "Every cost stacked under the revenue line, so the surplus is visible."],
      ["Enquiry funnel", "Enquiries, reservations and confirmed bookings for the month."],
      ["Operations", "Bookings held, weekend slots, cancellations and overdue balances."],
    ];
    return (
      <div>
        <header className="mb-5">
          <p className="eyebrow">{BRAND.name}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight">No weeks entered yet</h1>
          <p className="mt-1 text-sm text-muted-foreground">The dashboard fills in as soon as the first week is saved.</p>
        </header>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {panels.map(([title, text]) => (
            <Panel key={title} title={title}>
              <EmptyPanel title="Nothing to show yet" canEnter={owner}>
                {text}
              </EmptyPanel>
            </Panel>
          ))}
        </div>
      </div>
    );
  }

  const tiles = scorecard(ds, week);
  const ops = opsStrip(ds, week);
  const alarms = activeAlarms(ds, week);
  const notices = missingNotices(ds, week);
  const cards = alarms.map((alarm) => ({ alarm, points: alarmChart(ds, alarm.metric, week) }));
  const weekly = revenueWeekly(ds, week);
  const monthly = revenueMonthly(ds, week);
  const stack = costStack(ds, week);
  const f = funnel(ds, week);
  const v = verdict(tiles, alarms.length);
  const picker = dashboardWeeks(ds, currentWeek, week);
  const noRevenue = weekly.every((p) => p.value === null);
  const noCosts = stack.points.every((p) => p.revenue === null && Object.values(p.costs).every((c) => c === null));
  const noFunnel = f.stages.every((s) => s.value === null);

  return (
    <div>
      {/* a. Header */}
      <header className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div className="min-w-0">
          <p className="eyebrow">{BRAND.name}</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight md:text-3xl">
            Week of <span className="num">{weekRangeLabel(week)}</span>
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <p className={cn("flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-semibold", VERDICT_STYLE[v.tone])}>
            <span aria-hidden>{VERDICT_ICON[v.tone]}</span>
            {v.word}
            <span className="num font-medium text-foreground">
              {v.on}/{v.total}
            </span>
            <span className="font-normal text-muted-foreground">on target</span>
          </p>
          <a
            href="#alarms"
            className={cn(
              "flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-semibold",
              alarms.length > 0 ? "border-bad bg-bad text-destructive-foreground" : "border-border-strong text-muted-foreground hover:text-foreground",
            )}
          >
            <span className="num">{alarms.length}</span> {alarms.length === 1 ? "alarm" : "alarms"}
            <span aria-hidden>↓</span>
          </a>
          <WeekSelect basePath="/" week={week} options={picker.options} previous={picker.previous} next={picker.next} />
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-12">
        {/* b. Scorecard row */}
        <section aria-label="Scorecard" className="col-span-2 grid grid-cols-2 gap-3 md:grid-cols-3 lg:col-span-12 xl:grid-cols-5">
          {tiles.map((tile, i) => (
            <ScoreTile key={tile.key} tile={tile} index={i} />
          ))}
          {tiles.length === 0 && (
            <div className="col-span-full">
              <EmptyPanel title="No scorecard metrics" canEnter={false}>
                Give a metric the placement “scorecard” on the Metrics page to show it here.
              </EmptyPanel>
            </div>
          )}
        </section>

        {/* Laptop: detail on the left, alarms and funnel on the right. Phone: the wrappers dissolve
            and the alarms panel moves up to sit right under the scorecard. */}
        <div className="contents lg:col-span-8 lg:flex lg:flex-col lg:gap-3">
        {/* c. Revenue chart */}
        <Panel id="revenue" title="Booking revenue · 26 weeks" className="order-2 col-span-2 lg:order-none">
          {noRevenue ? (
            <EmptyPanel title="No revenue in these 26 weeks" canEnter={owner}>
              Weekly bars against the target line appear here once Booking revenue is entered.
            </EmptyPanel>
          ) : (
            <RevenueChart weekly={weekly} monthly={monthly} />
          )}
        </Panel>

        {/* d. Cost stack */}
        <Panel id="costs" title="Costs against revenue · 26 weeks" className="order-3 col-span-2 lg:order-none">
          {noCosts ? (
            <EmptyPanel title="No costs or revenue in these 26 weeks" canEnter={owner}>
              Each cost is stacked under the revenue line, so the surplus shows as the space between.
            </EmptyPanel>
          ) : (
            <CostChart stack={stack} />
          )}
        </Panel>

        {/* f. Ops strip */}
        <Panel id="ops" title="Operations this week" className="order-5 col-span-2 lg:order-none">
          {ops.length === 0 ? (
            <EmptyPanel title="No operations metrics" canEnter={false}>
              Give a metric the placement “ops” on the Metrics page to show it here.
            </EmptyPanel>
          ) : (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
              {ops.map((tile) => (
                <OpsTile key={tile.key} tile={tile} />
              ))}
            </div>
          )}
        </Panel>
        </div>
        <div className="contents lg:col-span-4 lg:flex lg:flex-col lg:gap-3">
        {/* g. Alarms panel: beside the revenue chart on a laptop, right under the scorecard on a phone. */}
        <Panel
          id="alarms"
          title="Alarms"
          className="order-1 col-span-2 lg:order-none"
          aside={<span className="num text-xs text-muted-foreground">{alarms.length} active{notices.length > 0 ? ` · ${notices.length} without data` : ""}</span>}
        >
          <AlarmsPanel cards={cards} notices={notices} />
        </Panel>

        {/* e. Funnel */}
        <Panel
          id="funnel"
          title={`Enquiry funnel · ${f.monthLabel}`}
          className="order-4 col-span-2 lg:order-none"
          aside={<span className={cn("num text-xs", f.partial ? "text-muted-foreground" : "text-faint")}>{f.coverage}</span>}
        >
          {noFunnel ? (
            <EmptyPanel title={`No pipeline figures for ${f.monthLabel}`} canEnter={owner}>
              Enquiries, reservations and confirmed bookings for the month appear here.
            </EmptyPanel>
          ) : (
            <FunnelView funnel={f} />
          )}
        </Panel>

        </div>
      </div>

      <p className="mt-5 text-xs text-faint">
        Showing the week of {weekRangeLabel(week)}. Weeks run Monday to Sunday, Manila time. A figure that was not entered is shown as “—” or a gap, never as zero.{" "}
        <Link href={`/review?week=${week}`} className="text-muted-foreground underline underline-offset-4 hover:text-foreground">
          Open the review for this week
        </Link>
      </p>
    </div>
  );
}
