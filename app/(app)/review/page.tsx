import type { Metadata } from "next";
import Link from "next/link";
import { EmptyPanel } from "@/components/dash/bits";
import { PrintButton } from "@/components/print-button";
import { WeekSelect } from "@/components/week-select";
import { requireSession } from "@/lib/auth";
import { BRAND } from "@/lib/brand";
import type { Tile } from "@/lib/kpi/charts";
import { buildReview, verdict } from "@/lib/kpi/review";
import { referenceWeek } from "@/lib/kpi/series";
import { manilaDate } from "@/lib/kpi/weeks";
import { getDb } from "@/lib/db";
import { dashboardWeeks, firstParam, pageData } from "@/lib/page-data";
import { autoCount } from "@/lib/pull";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Monday review" };
export const dynamic = "force-dynamic";

const ARROW = { up: "▲", down: "▼", flat: "■" } as const;
const TONE = { good: "text-good", bad: "text-bad", neutral: "text-muted-foreground" } as const;

function Section({ title, count, children, className }: { title: string; count?: number; children: React.ReactNode; className?: string }) {
  return (
    <section className={cn("review-section panel p-4", className)}>
      <h2 className="eyebrow mb-2">
        {title}
        {count !== undefined && <span className="num ml-2 text-foreground">{count}</span>}
      </h2>
      {children}
    </section>
  );
}

const None = ({ children }: { children: React.ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>;

function status(t: Tile): { text: string; className: string } {
  if (t.missing) return { text: "◌ No data", className: "text-warn" };
  if (!t.bar) return { text: "No target", className: "text-muted-foreground" };
  if (t.inAlarm) return { text: `✕ Off target · alarm, ${t.streak} weeks`, className: "text-bad" };
  return t.bar.onTarget ? { text: "✓ On target", className: "text-good" } : { text: "✕ Off target", className: "text-bad" };
}

export default async function ReviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const role = await requireSession();
  const { ds, currentWeek } = await pageData();
  const week = referenceWeek(ds, currentWeek, firstParam((await searchParams).week));

  if (!week) {
    return (
      <div className="mx-auto max-w-3xl">
        <p className="eyebrow">{BRAND.name}</p>
        <h1 className="mb-4 mt-1 text-2xl font-semibold tracking-tight">Monday review</h1>
        <EmptyPanel title="No weeks entered yet" canEnter={role === "owner"}>
          Once a week is saved, this page writes the Monday summary: what improved, what got worse, which alarms are active and what is missing.
        </EmptyPanel>
      </div>
    );
  }

  const review = buildReview(ds, week);
  const v = verdict(review.scorecard, review.alarms.length);
  const picker = dashboardWeeks(ds, currentWeek, week);
  // SPEC-07 section 6.4: how many of the week's values came from the other systems.
  const counted = await autoCount(await getDb(), week);

  return (
    <article className="review mx-auto max-w-4xl">
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="eyebrow">{BRAND.name} · Monday review</p>
          <h1 className="mt-1 text-2xl font-semibold tracking-tight md:text-3xl">
            Week of <span className="num">{review.weekLabel}</span>
          </h1>
        </div>
        <div className="no-print flex flex-wrap items-center gap-2">
          <WeekSelect basePath="/review" week={week} options={picker.options} previous={picker.previous} next={picker.next} />
          <PrintButton />
        </div>
      </header>

      {/* Headline */}
      <p
        className={cn(
          "review-headline mb-4 rounded-md border px-4 py-3 text-lg font-semibold leading-snug",
          v.tone === "good" ? "border-good/50 bg-good-soft" : v.tone === "bad" ? "border-bad/50 bg-bad-soft" : "border-warn/50 bg-warn-soft",
        )}
      >
        {review.headline}
      </p>
      {counted.auto > 0 && (
        <p className="-mt-2 mb-4 text-sm text-muted-foreground" data-auto-count>
          <span className="num font-semibold text-foreground">{counted.auto}</span> of this week&rsquo;s <span className="num">{counted.total}</span> entered{" "}
          {counted.total === 1 ? "value" : "values"} {counted.auto === 1 ? "was" : "were"} filled in automatically from the other systems; the rest {counted.total - counted.auto === 1 ? "was" : "were"} typed or imported.
        </p>
      )}

      {/* Scorecard as a compact table */}
      <Section title="Scorecard" className="mb-3">
        {review.scorecard.length === 0 ? (
          <None>No metrics are placed on the scorecard.</None>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full border-collapse text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th scope="col" className="border-b border-border py-1.5 pr-3 font-medium">Metric</th>
                  <th scope="col" className="border-b border-border px-3 py-1.5 text-right font-medium">This week</th>
                  <th scope="col" className="border-b border-border px-3 py-1.5 text-right font-medium">Target</th>
                  <th scope="col" className="border-b border-border px-3 py-1.5 text-right font-medium">vs last week</th>
                  <th scope="col" className="border-b border-border py-1.5 pl-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {review.scorecard.map((t) => {
                  const s = status(t);
                  return (
                    <tr key={t.key}>
                      <th scope="row" className="whitespace-nowrap border-b border-border py-1.5 pr-3 text-left font-medium">{t.name}</th>
                      <td className="num whitespace-nowrap border-b border-border px-3 py-1.5 text-right font-semibold">{t.valueFull}</td>
                      <td className="num whitespace-nowrap border-b border-border px-3 py-1.5 text-right text-muted-foreground">
                        {t.target === null ? "—" : `${t.direction === "down" ? "max " : ""}${t.targetText}`}
                      </td>
                      <td className={cn("num whitespace-nowrap border-b border-border px-3 py-1.5 text-right", t.change ? TONE[t.change.tone] : "text-muted-foreground")}>
                        {t.change ? `${ARROW[t.change.arrow]} ${t.change.label}` : "—"}
                      </td>
                      <td className={cn("whitespace-nowrap border-b border-border py-1.5 pl-3 font-medium", s.className)}>{s.text}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <div className="review-columns grid gap-3 md:grid-cols-2">
        <Section title="What improved" count={review.improved.length + review.improvedMore}>
          {review.improved.length === 0 ? (
            <None>Nothing moved in the right direction against last week.</None>
          ) : (
            <ol className="space-y-1.5 text-sm">
              {review.improved.map((line) => (
                <li key={line.key} className="flex gap-2">
                  <span aria-hidden className="text-good">✓</span>
                  {line.text}.
                </li>
              ))}
            </ol>
          )}
          {review.improvedMore > 0 && <p className="mt-1.5 text-xs text-muted-foreground">and {review.improvedMore} smaller improvement{review.improvedMore === 1 ? "" : "s"}.</p>}
        </Section>

        <Section title="What got worse" count={review.worse.length + review.worseMore}>
          {review.worse.length === 0 ? (
            <None>Nothing moved in the wrong direction against last week.</None>
          ) : (
            <ol className="space-y-1.5 text-sm">
              {review.worse.map((line) => (
                <li key={line.key} className="flex gap-2">
                  <span aria-hidden className="text-bad">✕</span>
                  {line.text}.
                </li>
              ))}
            </ol>
          )}
          {review.worseMore > 0 && <p className="mt-1.5 text-xs text-muted-foreground">and {review.worseMore} smaller decline{review.worseMore === 1 ? "" : "s"}.</p>}
        </Section>

        <Section title="Active alarms" count={review.alarms.length}>
          {review.alarms.length === 0 ? (
            <None>All clear. No metric has been off target long enough to alarm.</None>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {review.alarms.map((a) => (
                <li key={a.metric.key} className="flex flex-wrap items-baseline gap-x-2">
                  <span aria-hidden className="text-bad">▲</span>
                  <span className="font-semibold">{a.text}</span>
                  {a.isNew && <span className="review-tag rounded bg-bad px-1.5 text-[0.6875rem] font-bold uppercase text-destructive-foreground">New this week</span>}
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Cleared this week" count={review.cleared.length}>
          {review.cleared.length === 0 ? (
            <None>No alarm cleared this week.</None>
          ) : (
            <ul className="space-y-1.5 text-sm">
              {review.cleared.map((c) => (
                <li key={c.metric.key} className="flex gap-2">
                  <span aria-hidden className="text-good">✓</span>
                  {c.text}.
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Missing data" count={review.missing.length}>
          {review.missing.length === 0 ? (
            <None>Every active metric has a figure for this week.</None>
          ) : (
            <ul className="space-y-1 text-sm">
              {review.missing.map((n) => (
                <li key={n.metric.key} className="flex gap-2">
                  <span aria-hidden className="text-warn">◌</span>
                  {n.text}.
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Owner's note">{review.note ? <p className="whitespace-pre-line text-sm">{review.note}</p> : <None>No note for this week.</None>}</Section>
      </div>

      <footer className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-faint">
        <p>
          Written by rules from the entered figures, not by AI. Changes compare with the week before. Printed {manilaDate()} (Manila).
        </p>
        <Link href={`/?week=${week}`} className="no-print text-muted-foreground underline underline-offset-4 hover:text-foreground">
          Open the dashboard for this week
        </Link>
      </footer>
    </article>
  );
}
