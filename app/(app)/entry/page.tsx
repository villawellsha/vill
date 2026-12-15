import type { Metadata } from "next";
import { PageHeader } from "@/components/page-header";
import { WeekSelect } from "@/components/week-select";
import { requireOwnerPage } from "@/lib/auth";
import { defaultEntryWeek, isFullyEntered, NOTE_MAX } from "@/lib/entries";
import { formatValue } from "@/lib/kpi/format";
import { activeMetrics, enteredAt, valueAt, weeksWithEntries } from "@/lib/kpi/series";
import { CATEGORIES, CATEGORY_LABEL } from "@/lib/kpi/types";
import { addWeeks, isMonday, weekRangeLabel, weeksEndingAt } from "@/lib/kpi/weeks";
import { getDb } from "@/lib/db";
import { firstParam, pageData, weekOptions } from "@/lib/page-data";
import { linkedSources, pullsForWeek, SOURCE_LABEL, weekAutoInfo } from "@/lib/pull";
import { catchUpPull } from "@/lib/pull-lazy";
import { readSuiteConfig } from "@/lib/suite/config";
import { EntryForm, type EntryGroup } from "./entry-form";
import { ImportPanel } from "./import-panel";
import { PullPanel, type PullLine } from "./pull-panel";

/** "Mon 14 Dec, 6:02 AM" in Manila. */
function fetchedLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", hour12: true }).format(date);
}

export const metadata: Metadata = { title: "Enter week" };
export const dynamic = "force-dynamic";

export default async function EntryPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOwnerPage();
  // SPEC-07: a Monday pull that was missed runs after this response. Does nothing when no system is linked.
  await catchUpPull();
  const { ds, currentWeek } = await pageData();
  const asked = firstParam((await searchParams).week);
  // Future weeks are not allowed: an out-of-range or non-Monday week falls back to the default.
  const week = asked && isMonday(asked) && asked <= currentWeek ? asked : defaultEntryWeek(ds, currentWeek);
  const lastWeek = addWeeks(week, -1);

  // SPEC-07: which values are automatic, and the automatic figure beside a typed one.
  const db = await getDb();
  const [auto, pulls] = await Promise.all([weekAutoInfo(db, week), pullsForWeek(db, week)]);
  const linked = linkedSources(readSuiteConfig("kpi"));
  const pullApps = [...new Set([...linked, ...pulls.map((p) => p.app)])];
  const pullLines: PullLine[] = pullApps.map((app) => {
    const pull = pulls.find((p) => p.app === app);
    if (!pull) return { app, label: SOURCE_LABEL[app], state: "none", text: week === currentWeek ? "fetched after the week ends" : "not fetched yet for this week" };
    if (pull.status === "ok") return { app, label: SOURCE_LABEL[app], state: "ok", text: `fetched ${fetchedLabel(pull.fetched_at)}` };
    return { app, label: SOURCE_LABEL[app], state: "failed", text: `${pull.reason ?? "did not answer"} (tried ${fetchedLabel(pull.fetched_at)})` };
  });
  const pullStamp = pulls.map((p) => p.fetched_at).sort().pop() ?? "";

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
        isAuto: auto.get(m.key)?.source === "auto",
        auto: (() => {
          const figure = auto.get(m.key)?.auto;
          if (!figure || m.kind !== "entered") return null;
          const from = m.source_app && m.source_app in SOURCE_LABEL ? SOURCE_LABEL[m.source_app as keyof typeof SOURCE_LABEL] : "other system";
          return { value: figure.value, text: formatValue(m.unit, figure.value), fetched: fetchedLabel(figure.fetchedAt), from };
        })(),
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
      {pullLines.length > 0 && <PullPanel week={week} lines={pullLines} canFetch={linked.length > 0 && week < currentWeek} />}
      {/* Keyed on the week so the fields reset when another week is picked, and on the last fetch so fetched figures appear. */}
      <EntryForm key={`${week}|${pullStamp}`} week={week} groups={groups} note={ds.notes.get(week) ?? ""} noteMax={NOTE_MAX} />
      <ImportPanel templateHref={`/entry/template?week=${week === currentWeek ? addWeeks(currentWeek, -1) : week}`} />
    </div>
  );
}
