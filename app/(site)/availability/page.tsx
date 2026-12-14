import type { Metadata } from "next";
import Link from "next/link";
import { CalendarGrid, CalendarLegend, DayInner, dayCellClass, STATE_WORDS } from "@/components/calendar-grid";
import { Check, ChevronLeft, ChevronRight, Cross } from "@/components/icons";
import { EmptyNote, PageIntro } from "@/components/site/section";
import { ButtonLink } from "@/components/ui/button";
import { site } from "@/content/site";
import { monthAvailability } from "@/lib/availability";
import { listPackages } from "@/lib/catalog";
import { addDays, addMonths, formatDate, formatMonth, formatSlotTimes, isDate, isMonth, manilaToday } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Availability", description: "See which dates and time slots are open at Villa Wellsha." };

type Search = { month?: string; package?: string; date?: string };

export default async function AvailabilityPage({ searchParams }: { searchParams: Promise<Search> }) {
  const params = await searchParams;
  const db = await getDb();
  const packages = await listPackages(db, { activeOnly: true });
  const settings = await getSettings(db);
  const today = manilaToday();
  const first = addDays(today, 1);
  const last = addDays(today, settings.maxDaysAhead);

  const selected = params.date && isDate(params.date) ? params.date : null;
  const filter = packages.find((p) => p.code === params.package) ?? null;
  let month = params.month && isMonth(params.month) ? params.month : (selected ?? first).slice(0, 7);
  if (month < first.slice(0, 7)) month = first.slice(0, 7);
  if (month > last.slice(0, 7)) month = last.slice(0, 7);

  const href = (next: { month?: string; package?: string | null; date?: string | null }) => {
    const q = new URLSearchParams();
    q.set("month", next.month ?? month);
    const pkg = next.package === undefined ? filter?.code : next.package;
    if (pkg) q.set("package", pkg);
    const date = next.date === undefined ? selected : next.date;
    if (date) q.set("date", date);
    return `/availability?${q.toString()}`;
  };

  if (packages.length === 0) {
    return (
      <>
        <PageIntro eyebrow="Availability" title="Check your date" />
        <div className="mx-auto max-w-6xl px-4 py-14 md:px-6">
          <EmptyNote title="Nothing to book online yet">
            <p>Packages are still being set up. Please call {site.mobile} to ask about your date.</p>
            <ButtonLink href="/contact" className="mt-6">Contact us</ButtonLink>
          </EmptyNote>
        </div>
      </>
    );
  }

  const days = await monthAvailability(db, month, { today, packageId: filter?.id });
  const day = selected && selected.slice(0, 7) === month ? days.get(selected) : undefined;
  const prev = addMonths(month, -1);
  const next = addMonths(month, 1);
  const chip = (active: boolean) =>
    cn("inline-flex h-10 shrink-0 items-center rounded-full border px-4 text-sm font-semibold", active ? "border-accent bg-accent text-accent-foreground" : "border-input bg-card hover:bg-muted");

  return (
    <>
      <PageIntro eyebrow="Availability" title="Check your date">
        <p>Pick a date to see each package&apos;s time slots. Online bookings open from tomorrow, up to {settings.maxDaysAhead} days ahead.</p>
      </PageIntro>
      <div className="mx-auto max-w-6xl px-4 py-10 md:px-6 md:py-14">
        <nav aria-label="Filter by package" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-2 md:mx-0 md:flex-wrap md:px-0">
          <Link href={href({ package: null })} className={chip(!filter)} aria-current={!filter ? "true" : undefined}>All packages</Link>
          {packages.map((p) => (
            <Link key={p.id} href={href({ package: p.code })} className={chip(filter?.id === p.id)} aria-current={filter?.id === p.id ? "true" : undefined}>{p.name}</Link>
          ))}
        </nav>

        <div className="mt-8 grid gap-10 lg:grid-cols-[1fr_1fr] lg:gap-14">
          <section aria-label={`Calendar for ${formatMonth(month)}`}>
            <div className="mb-4 flex items-center justify-between">
              {prev >= first.slice(0, 7) ? (
                <Link href={href({ month: prev, date: null })} className="flex h-11 w-11 items-center justify-center rounded-full border border-input bg-card hover:bg-muted" aria-label={`Previous month, ${formatMonth(prev)}`}><ChevronLeft /></Link>
              ) : (<span className="h-11 w-11" />)}
              <h2 className="display text-2xl" aria-live="polite">{formatMonth(month)}</h2>
              {next <= last.slice(0, 7) ? (
                <Link href={href({ month: next, date: null })} className="flex h-11 w-11 items-center justify-center rounded-full border border-input bg-card hover:bg-muted" aria-label={`Next month, ${formatMonth(next)}`}><ChevronRight /></Link>
              ) : (<span className="h-11 w-11" />)}
            </div>
            <CalendarGrid
              month={month}
              renderDay={(date) => {
                const state = days.get(date)?.state ?? "closed";
                if (state === "closed") {
                  return (<span className={dayCellClass(state, false)}><span className="font-normal">{Number(date.slice(8))}</span><span className="sr-only">, {STATE_WORDS.closed}</span></span>);
                }
                return (
                  <Link href={`${href({ date })}#day`} scroll={false} className={dayCellClass(state, date === selected)} aria-current={date === selected ? "date" : undefined}>
                    <DayInner date={date} state={state} />
                    <span className="sr-only">, {formatDate(date)}: {STATE_WORDS[state]}</span>
                  </Link>
                );
              }}
            />
            <div className="mt-5"><CalendarLegend single={Boolean(filter)} /></div>
          </section>

          <section id="day" aria-live="polite" className="scroll-mt-24">
            {!day ? (
              <div className="rounded-xl border border-dashed border-input bg-card px-6 py-12 text-center">
                <p className="display text-2xl">Choose a date</p>
                <p className="mt-2 text-muted-foreground">Tap a date on the calendar to see its time slots.</p>
              </div>
            ) : (
              <>
                <h2 className="display text-2xl md:text-3xl">{formatDate(day.date)}</h2>
                <p className="mt-1 text-sm font-semibold text-muted-foreground">{day.state === "closed" ? "This date cannot be booked online." : STATE_WORDS[day.state === "some" && filter ? "some" : day.state]}</p>
                {day.state === "closed" && (
                  <p className="mt-4 text-muted-foreground">Online bookings open from tomorrow. For today, please call <a className="font-semibold text-primary underline" href={site.mobileHref}>{site.mobile}</a>.</p>
                )}
                <ul className="mt-5 space-y-4">
                  {day.state !== "closed" && day.packages.map(({ pkg, slots }) => (
                    <li key={pkg.id} className="rounded-xl border border-border bg-card p-4">
                      <h3 className="font-semibold">{pkg.name}</h3>
                      <ul className="mt-3 space-y-2">
                        {slots.map(({ slot, available }) => (
                          <li key={slot.id} className="flex items-center justify-between gap-3">
                            <span className="text-sm">
                              <span className="font-medium">{slot.label}</span>
                              <span className="tabular block text-muted-foreground">{formatSlotTimes(slot.start_time, slot.end_time, slot.ends_next_day)}</span>
                            </span>
                            {available ? (
                              <Link href={`/book?package=${pkg.code}&slot=${slot.id}&date=${day.date}`} className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
                                <Check width={16} height={16} /> Available · Book
                              </Link>
                            ) : (
                              <span className="inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border border-bad/25 bg-bad-soft px-4 text-sm font-semibold text-bad"><Cross width={16} height={16} /> Taken</span>
                            )}
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        </div>
      </div>
    </>
  );
}
