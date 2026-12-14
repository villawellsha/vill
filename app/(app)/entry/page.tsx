import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { WeekSelect } from "@/components/week-select";
import { requireOwnerPage } from "@/lib/auth";
import { defaultEntryWeek, isFullyEntered, NOTE_MAX } from "@/lib/entries";
import { formatValue } from "@/lib/kpi/format";
import { activeMetrics, enteredAt, valueAt, weeksWithEntries } from "@/lib/kpi/series";
import { CATEGORIES, CATEGORY_LABEL } from "@/lib/kpi/types";
import { addWeeks, isMonday, weekRangeLabel, weeksEndingAt } from "@/lib/kpi/weeks";
import { firstParam, pageData, weekOptions } from "@/lib/page-data";
import { EntryForm, type EntryGroup } from "./entry-form";
import { ImportPanel } from "./import-panel";

export const metadata: Metadata = { title: "Enter week" };
export const dynamic = "force-dynamic";

export default async function EntryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOwnerPage();
  const { ds, currentWeek } = await pageData();
  const asked = firstParam((await searchParams).week);
  // Future weeks are not allowed: an out-of-range or non-Monday week falls back to the default.
  const week = asked && isMonday(asked) && asked <= currentWeek ? asked : defaultEntryWeek(ds, currentWeek);
  const lastWeek = addWeeks(week, -1);

  const metrics = activeMetrics(ds);
  const groups: EntryGroup[] = CATEGORIES.map((category) => ({
    label: CATEGORY_LABEL[category],
    rows: metrics
      .filter((m) => m.category === category)
      .sort((a, b) => Number(a.kind === "derived") - Number(b.kind === "derived"))
      .map((m) => ({
        key: m.key,
        name: m.name,
        help: m.help,
        unit: m.unit,
        kind: m.kind,
        stored: m.kind === "entered" ? String(enteredAt(ds, m.key, week) ?? "") : "",
        last: formatValue(m.unit, valueAt(ds, m, lastWeek)),
      })),
  })).filter((g) => g.rows.length > 0);

  const hasData = new Set(weeksWithEntries(ds));
  const recent = weeksEndingAt(currentWeek, 30);
  const options = weekOptions([...new Set([...recent, week])], (w) =>
    w === currentWeek ? " · in progress" : isFullyEntered(ds, w) ? " · complete" : hasData.has(w) ? " · partly entered" : " · empty",
  );

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        eyebrow="Enter the week"
        title={`Week of ${weekRangeLabel(week)}`}
        description={week === currentWeek ? "This week is still in progress. Figures are normally entered after the week ends." : "Type each figure for Monday to Sunday. Leave a field empty when you do not have the number."}
      >
        <WeekSelect basePath="/entry" week={week} options={options} previous={lastWeek} next={week < currentWeek ? addWeeks(week, 1) : null} />
      </PageHeader>
      {/* Keyed on the week so the fields reset when another week is picked. */}
      <EntryForm key={week} week={week} groups={groups} note={ds.notes.get(week) ?? ""} noteMax={NOTE_MAX} />
      <ImportPanel templateHref={`/entry/template?week=${week === currentWeek ? addWeeks(currentWeek, -1) : week}`} />
    </div>
  );
}
