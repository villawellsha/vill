import type { Metadata } from "next";
import Link from "next/link";
import { BedDouble, PartyPopper } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { PlaceholderTag } from "@/components/site/section";
import { timeWindowLabel } from "@/components/site/package-card";
import { peso } from "@/lib/pricing";
import { getPackageBySlug, listPackages } from "@/lib/repo/packages";
import { offersFor, type Offer } from "@/lib/services/bookings";
import { getSettings } from "@/lib/site";
import { addDays, fmtDate, fmtShortDate, fmtTime, isValidDate, timeOf, todayManila } from "@/lib/time";
import { BookingFinish, type Summary } from "./finish";

const TITLE = "Check your date";
const DESCRIPTION =
  "See if Villa Wellsha is free on your date, pick a package and send a booking request in five short steps. No payment needed to request.";
export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/book" },
  openGraph: { title: `${TITLE} · Villa Wellsha`, description: DESCRIPTION, url: "/book" },
  twitter: { card: "summary_large_image", title: `${TITLE} · Villa Wellsha`, description: DESCRIPTION },
};

type Search = Promise<Record<string, string | string[] | undefined>>;
type Step = "kind" | "when" | "package" | "details" | "review";
const STEPS: Step[] = ["kind", "when", "package", "details", "review"];
const TITLES: Record<Step, string> = {
  kind: "What are you planning?",
  when: "When, and how many guests?",
  package: "Choose your package",
  details: "Your details",
  review: "Review and send",
};

export default async function BookPage({ searchParams }: { searchParams: Search }) {
  const raw = await searchParams;
  const get = (k: string) => {
    const v = raw[k];
    return (Array.isArray(v) ? v[0] : v)?.trim() || "";
  };
  const settings = await getSettings();
  const today = todayManila();
  const hasPackages = (await listPackages({ activeOnly: true })).length > 0;

  // ---- Read the state from the URL, trusting nothing ----
  const preselected = get("pkg") ? await getPackageBySlug(get("pkg")) : null;
  const pkgSlug = preselected?.active ? preselected.slug : "";
  const kind: "event" | "stay" | "" = get("kind") === "event" || get("kind") === "stay" ? (get("kind") as "event" | "stay") : preselected?.active ? preselected.kind : "";
  const date = get("date");
  const checkIn = get("check_in");
  const checkOut = get("check_out");
  const paxRaw = get("pax");
  const pax = /^\d{1,4}$/.test(paxRaw) ? Number(paxRaw) : 0;
  const wanted = (STEPS.includes(get("step") as Step) ? get("step") : "") as Step | "";

  const whenErrors: Record<string, string> = {};
  const submittedWhen = wanted !== "" && wanted !== "kind" && wanted !== "when";
  if (kind === "event") {
    if (!isValidDate(date)) whenErrors.date = "Pick your event date.";
    else if (date < today) whenErrors.date = "That date has passed. Pick a future date.";
  } else if (kind === "stay") {
    if (!isValidDate(checkIn)) whenErrors.check_in = "Pick your check-in date.";
    else if (checkIn < today) whenErrors.check_in = "That date has passed. Pick a future date.";
    if (!isValidDate(checkOut)) whenErrors.check_out = "Pick your check-out date.";
    else if (isValidDate(checkIn) && checkOut <= checkIn) whenErrors.check_out = "Check-out must be after check-in.";
  }
  if (pax < 1) whenErrors.pax = "Enter how many guests are coming.";
  const whenOk = kind !== "" && Object.keys(whenErrors).length === 0;

  // ---- Work out which step can actually be shown ----
  let step: Step = !kind ? "kind" : wanted === "kind" ? "kind" : !whenOk || wanted === "when" || wanted === "" ? "when" : "package";
  let offers: Offer[] = [];
  let chosen: Offer | undefined;
  let notice = "";
  if (step === "package" && kind) {
    offers = await offersFor(kind, kind === "stay" ? { checkIn, checkOut } : { date }, pax);
    if (pkgSlug) chosen = offers.find((o) => o.pkg.slug === pkgSlug);
    if ((wanted === "details" || wanted === "review") && chosen) step = wanted;
    else if (pkgSlug && !chosen && preselected && preselected.kind === kind) {
      notice =
        pax > preselected.max_pax
          ? `${preselected.name} takes up to ${preselected.max_pax} guests. Here is what fits ${pax}.`
          : `${preselected.name} is not available for that date. Here is what is free.`;
    }
  }

  // ---- URL builders (state stays in the URL) ----
  const base: Record<string, string> = {};
  if (kind) base.kind = kind;
  if (kind === "event" && date) base.date = date;
  if (kind === "stay" && checkIn) base.check_in = checkIn;
  if (kind === "stay" && checkOut) base.check_out = checkOut;
  if (pax) base.pax = String(pax);
  const url = (s: Step, extra: Record<string, string> = {}, keepPkg = true) => {
    const q = new URLSearchParams({ step: s, ...base, ...(keepPkg && pkgSlug ? { pkg: pkgSlug } : {}), ...extra });
    return `/book?${q.toString()}`;
  };
  const backHref: Record<Step, string> = {
    kind: "/",
    when: url("kind"),
    package: url("when"),
    details: url("package"),
    review: url("details"),
  };
  const stepNo = STEPS.indexOf(step) + 1;

  const whenSummary =
    kind === "stay" && whenOk
      ? `${fmtShortDate(checkIn)} – ${fmtDate(checkOut)}`
      : kind === "event" && whenOk
        ? fmtDate(date)
        : "";

  let summary: Summary | null = null;
  if (chosen) {
    const q = chosen.quote;
    const lines =
      chosen.pkg.kind === "stay"
        ? q.days.map((d) => ({ label: `${fmtDate(d.date)} night${d.weekend ? " (weekend)" : ""}`, amount: peso(d.rate) }))
        : [{ label: `${chosen.pkg.name}${q.days[0].weekend ? " (weekend rate)" : ""}`, amount: peso(q.subtotal) }];
    if (q.extra_pax_total > 0) {
      lines.push({
        label: `${q.extra_pax} extra guest${q.extra_pax > 1 ? "s" : ""} × ${peso(chosen.pkg.extra_pax_fee)}${q.units > 1 ? ` × ${q.units} nights` : ""}`,
        amount: peso(q.extra_pax_total),
      });
    }
    summary = {
      packageName: chosen.pkg.name,
      when:
        chosen.pkg.kind === "stay"
          ? `${fmtDate(checkIn)}, ${fmtTime(timeOf(chosen.window.start_at))} to ${fmtDate(checkOut)}, ${fmtTime(timeOf(chosen.window.end_at))} (${q.units} night${q.units > 1 ? "s" : ""})`
          : `${fmtDate(date)}, ${fmtTime(timeOf(chosen.window.start_at))} – ${fmtTime(timeOf(chosen.window.end_at))}`,
      guests: `${pax}`,
      lines,
      total: peso(q.total),
      deposit: peso(q.deposit_due),
      depositPercent: settings.deposit_percent,
    };
  }

  return (
    <div className="container-page max-w-2xl py-8 md:py-14">
      <div className="mb-6">
        <Link href={backHref[step]} className="inline-flex min-h-11 items-center text-muted-foreground underline underline-offset-4">
          ← {step === "kind" ? "Home" : "Back"}
        </Link>
        <p className="mt-2 text-sm font-semibold uppercase tracking-[0.14em] text-accent" aria-live="polite">
          Step {stepNo} of {STEPS.length}
        </p>
        <div
          role="progressbar"
          aria-label="Booking progress"
          aria-valuemin={1}
          aria-valuemax={STEPS.length}
          aria-valuenow={stepNo}
          className="mt-2 flex gap-1.5"
        >
          {STEPS.map((s, i) => (
            <span key={s} className={`h-1.5 flex-1 rounded-full ${i < stepNo ? "bg-accent" : "bg-border"}`} />
          ))}
        </div>
        <h1 className="mt-5 text-3xl font-medium tracking-tight md:text-4xl">{TITLES[step]}</h1>
        {step !== "kind" && step !== "when" && whenSummary ? (
          <p className="mt-2 text-muted-foreground">
            {kind === "stay" ? "Stay" : "Event"} · {whenSummary} · {pax} guest{pax > 1 ? "s" : ""}
            {chosen && step !== "package" ? ` · ${chosen.pkg.name}` : ""}
          </p>
        ) : null}
      </div>

      {!hasPackages ? (
        <div className="rounded-lg border border-dashed bg-card p-8 text-center">
          <h2 className="text-2xl font-medium">Online booking is not open yet</h2>
          <p className="mx-auto mt-2 max-w-md text-muted-foreground">Send us your date and we will reply with what is available.</p>
          <Button asChild variant="accent" className="mt-6">
            <Link href="/quote">Send your date</Link>
          </Button>
        </div>
      ) : step === "kind" ? (
        <ul className="grid gap-4">
          {[
            { k: "event", title: "An event", line: "Birthday, baptism, wedding, reunion or a company meeting.", Icon: PartyPopper },
            { k: "stay", title: "An overnight stay", line: "The whole villa for one night or more, Airbnb-style.", Icon: BedDouble },
          ].map(({ k, title, line, Icon }) => (
            <li key={k}>
              <Link
                href={`/book?${new URLSearchParams({ step: "when", kind: k, ...(preselected?.active && preselected.kind === k ? { pkg: preselected.slug } : {}) })}`}
                className="flex min-h-24 items-center gap-5 rounded-lg border bg-card p-5 transition-colors hover:border-accent hover:bg-accent-soft"
              >
                <Icon aria-hidden className="size-9 shrink-0 text-accent" strokeWidth={1.5} />
                <span>
                  <span className="block text-xl font-semibold">{title}</span>
                  <span className="block text-muted-foreground">{line}</span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : step === "when" ? (
        <form method="get" action="/book" className="space-y-4" noValidate>
          <input type="hidden" name="step" value="package" />
          <input type="hidden" name="kind" value={kind} />
          {pkgSlug ? <input type="hidden" name="pkg" value={pkgSlug} /> : null}
          {kind === "event" ? (
            <Field id="date" label="Event date" error={submittedWhen ? whenErrors.date : undefined}>
              {(p) => <Input {...p} type="date" name="date" min={today} defaultValue={isValidDate(date) ? date : ""} required />}
            </Field>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field id="check_in" label="Check-in" error={submittedWhen ? whenErrors.check_in : undefined}>
                {(p) => <Input {...p} type="date" name="check_in" min={today} defaultValue={isValidDate(checkIn) ? checkIn : ""} required />}
              </Field>
              <Field id="check_out" label="Check-out" error={submittedWhen ? whenErrors.check_out : undefined}>
                {(p) => (
                  <Input {...p} type="date" name="check_out" min={addDays(today, 1)} defaultValue={isValidDate(checkOut) ? checkOut : isValidDate(checkIn) ? addDays(checkIn, 1) : ""} required />
                )}
              </Field>
            </div>
          )}
          <Field id="pax" label="Number of guests" hint="Count everyone, including children." error={submittedWhen ? whenErrors.pax : undefined}>
            {(p) => <Input {...p} type="number" name="pax" inputMode="numeric" min={1} max={1000} defaultValue={pax || ""} required />}
          </Field>
          <Button type="submit" variant="accent" size="lg" className="w-full">
            See what is available
          </Button>
        </form>
      ) : step === "package" ? (
        <>
          {notice ? (
            <p role="status" className="mb-4 rounded-md bg-[var(--status-pending-bg)] p-3 text-[var(--status-pending)]">
              {notice}
            </p>
          ) : null}
          {offers.length ? (
            <ul className="grid gap-4">
              {[...offers].sort((a, b) => Number(b.pkg.slug === pkgSlug) - Number(a.pkg.slug === pkgSlug)).map((o) => (
                <li key={o.pkg.id}>
                  <Link
                    href={url("details", { pkg: o.pkg.slug }, false)}
                    className={`block rounded-lg border bg-card p-5 transition-colors hover:border-accent hover:bg-accent-soft ${o.pkg.slug === pkgSlug ? "border-2 border-accent" : ""}`}
                  >
                    <span className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                      <span className="text-xl font-semibold">{o.pkg.name}</span>
                      <span className="text-xl font-semibold">{peso(o.quote.total)}</span>
                    </span>
                    <span className="mt-1 block text-muted-foreground">{timeWindowLabel(o.pkg)}</span>
                    <span className="mt-1 block text-muted-foreground">
                      {o.pkg.included_pax} guests included, up to {o.pkg.max_pax}
                      {o.quote.extra_pax_total > 0 ? ` · includes ${peso(o.quote.extra_pax_total)} for ${o.quote.extra_pax} extra guest${o.quote.extra_pax > 1 ? "s" : ""}` : ""}
                    </span>
                    <span className="mt-3 flex flex-wrap items-center gap-3">
                      <span className="font-semibold text-accent">Choose this package →</span>
                      {o.pkg.slug === pkgSlug ? <span className="rounded-full bg-accent px-2.5 py-0.5 text-xs font-semibold text-accent-foreground">Your pick</span> : null}
                      {settings.rates_are_placeholder ? <PlaceholderTag>Sample rate</PlaceholderTag> : null}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <div className="rounded-lg border border-dashed bg-card p-8 text-center">
              <h2 className="text-2xl font-medium">Nothing is free for that</h2>
              <p className="mx-auto mt-2 max-w-md text-muted-foreground">
                The villa is booked or closed on that date, or no package fits {pax} guest{pax > 1 ? "s" : ""}. Try another date, or ask us for a custom quote.
              </p>
              <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
                <Button asChild variant="accent">
                  <Link href={url("when")}>Try another date</Link>
                </Button>
                <Button asChild variant="outline">
                  <Link href="/quote">Request a custom quote</Link>
                </Button>
              </div>
            </div>
          )}
        </>
      ) : chosen && summary ? (
        <BookingFinish
          step={step}
          selection={
            kind === "stay"
              ? { kind: "stay", check_in: checkIn, check_out: checkOut, pax, pkg: chosen.pkg.slug }
              : { kind: "event", date, pax, pkg: chosen.pkg.slug }
          }
          summary={summary}
          defaultOccasion={kind === "stay" ? "stay" : chosen.pkg.occasions.length === 1 ? chosen.pkg.occasions[0] : ""}
          detailsHref={url("details")}
          reviewHref={url("review")}
          packageHref={url("package")}
        />
      ) : null}
    </div>
  );
}
