"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CalendarGrid, CalendarLegend, DayInner, dayCellClass, STATE_WORDS } from "@/components/calendar-grid";
import { Check, ChevronLeft, ChevronRight } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import type { DayState } from "@/lib/availability";
import { addDays, addMinutes, addMonths, formatDate, formatDateTime, formatMonth, formatSlotTimes } from "@/lib/dates";
import { guestsLabel, peso } from "@/lib/format";
import { priceLabel, quote, type Priced } from "@/lib/pricing";
import { cn } from "@/lib/utils";
import { reserve } from "./actions";

type SlotOption = { id: number; label: string; start: string; end: string; nextDay: boolean };
type PackageOption = Priced & {
  id: number;
  code: string;
  group: "celebrate" | "stay";
  summary: string;
  damage_deposit: number;
  slots: SlotOption[];
};
type DayInfo = { date: string; state: DayState; slots: { id: number; available: boolean }[] };

type Props = {
  packages: PackageOption[];
  terms: { depositPercent: number; fullPaymentDays: number; maxDaysAhead: number };
  gcash: { number: string; name: string };
  today: string;
  occasions: string[];
  idempotencyKey: string;
  initial: { packageCode: string | null; slotId: number | null; date: string | null };
};

const STEPS = ["Package", "Date and time", "Guests", "Your details", "Review and pay"];
const MOBILE = /^(09\d{9}|\+639\d{9})$/;

export function BookingForm({ packages, terms, gcash, today, occasions, idempotencyKey, initial }: Props) {
  const firstDate = addDays(today, 1);
  const lastDate = addDays(today, terms.maxDaysAhead);
  const initialPackage = packages.find((p) => p.code === initial.packageCode) ?? null;
  const initialDate = initial.date && initial.date >= firstDate && initial.date <= lastDate ? initial.date : null;

  const [step, setStep] = useState(initialPackage ? (initialDate && initial.slotId ? 2 : 1) : 0);
  const [packageCode, setPackageCode] = useState<string | null>(initialPackage?.code ?? null);
  const [date, setDate] = useState<string | null>(initialPackage ? initialDate : null);
  const [slotId, setSlotId] = useState<number | null>(initialPackage && initialDate ? initial.slotId : null);
  const [month, setMonth] = useState((initialDate ?? firstDate).slice(0, 7));
  const [guests, setGuests] = useState<number>(initialPackage?.min_guests ?? 0);
  const [occasion, setOccasion] = useState("");
  const [name, setName] = useState("");
  const [mobile, setMobile] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [reference, setReference] = useState("");
  const [agree, setAgree] = useState(false);
  const [website, setWebsite] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [copied, setCopied] = useState(false);

  // Availability for the chosen package, month by month, always from the server.
  const [days, setDays] = useState<Record<string, DayInfo[]>>({});
  const [loadError, setLoadError] = useState(false);
  const [reload, setReload] = useState(0);

  const pkg = packages.find((p) => p.code === packageCode) ?? null;
  const slot = pkg?.slots.find((s) => s.id === slotId) ?? null;
  const key = pkg ? `${pkg.code}:${month}:${reload}` : "";
  const monthDays = days[key];

  useEffect(() => {
    if (!pkg || days[key]) return;
    let cancelled = false;
    setLoadError(false);
    fetch(`/api/availability?package=${encodeURIComponent(pkg.code)}&month=${month}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("failed"))))
      .then((data: { days: DayInfo[] }) => {
        if (!cancelled) setDays((d) => ({ ...d, [key]: data.days }));
      })
      .catch(() => {
        if (!cancelled) setLoadError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [pkg, month, key, days]);

  // A date or slot that arrived in the link, or was chosen earlier, may have been taken since.
  const dayInfo = date && date.slice(0, 7) === month ? monthDays?.find((d) => d.date === date) : undefined;
  useEffect(() => {
    if (!dayInfo || slotId === null) return;
    const live = dayInfo.slots.find((s) => s.id === slotId);
    if (!live || !live.available) {
      setSlotId(null);
      setStep((s) => (s > 1 ? 1 : s));
      setError("That time slot is no longer available. Please pick another date or time.");
    }
  }, [dayInfo, slotId]);

  const headingRef = useRef<HTMLHeadingElement>(null);
  const mounted = useRef(false);
  useEffect(() => {
    if (!mounted.current) {
      mounted.current = true;
      return;
    }
    headingRef.current?.focus();
    window.scrollTo({ top: 0 });
  }, [step]);

  const price = useMemo(() => {
    if (!pkg || guests < pkg.min_guests || guests > pkg.max_guests || !Number.isInteger(guests)) return null;
    return quote(pkg, guests, terms, date ?? lastDate, today);
  }, [pkg, guests, terms, date, lastDate, today]);
  const dueAt = date && slot ? addMinutes(`${date} ${slot.start}`, -24 * 60) : null;

  const choosePackage = (p: PackageOption) => {
    if (p.code !== packageCode) {
      setPackageCode(p.code);
      setSlotId(null);
      setDate(null);
      setGuests(p.min_guests);
    }
    setError("");
  };

  const problem = useCallback(
    (at: number): string => {
      if (at === 0) return pkg ? "" : "Choose a package to continue.";
      if (at === 1) return date && slot ? "" : date ? "Choose a time slot to continue." : "Choose a date to continue.";
      if (at === 2) {
        if (!pkg) return "Choose a package first.";
        if (!Number.isInteger(guests) || guests < pkg.min_guests || guests > pkg.max_guests) return `${pkg.name} is for ${pkg.min_guests} to ${pkg.max_guests} guests.`;
        return "";
      }
      if (at === 3) {
        if (!name.trim()) return "Enter your name.";
        if (!MOBILE.test(mobile.replace(/[\s()-]/g, ""))) return "Enter a Philippine mobile number, like 0917 123 4567.";
        if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return "Enter a valid email address, or leave it blank.";
        return "";
      }
      if (!/^[A-Za-z0-9]{8,20}$/.test(reference.replace(/\s+/g, ""))) return "Enter the GCash reference number: 8 to 20 letters or digits.";
      if (!agree) return "Please tick the box to agree to the house rules.";
      return "";
    },
    [pkg, date, slot, guests, name, mobile, email, reference, agree],
  );

  async function submit() {
    if (!pkg || !slot || !date) return;
    setPending(true);
    setError("");
    try {
      const result = await reserve({
        packageId: pkg.id, slotId: slot.id, date, guests, occasion, name, mobile, email, notes, reference, agree, idempotencyKey, website,
      });
      // On success the server redirects to the guest's booking page; we only get here with a message.
      if (!result.ok) {
        setError(result.message);
        if (result.slotTaken) {
          // Keep everything typed; go back to pick another slot against fresh availability.
          setSlotId(null);
          setReload((n) => n + 1);
          setStep(1);
        }
      } else if (result.message) {
        setError(result.message);
      }
    } catch {
      setError("We could not reach the server. Check your connection and try again; nothing was saved.");
    } finally {
      setPending(false);
    }
  }

  function next() {
    const message = problem(step);
    if (message) {
      setError(message);
      return;
    }
    setError("");
    if (step === STEPS.length - 1) void submit();
    else setStep(step + 1);
  }

  const back = () => {
    setError("");
    setStep(Math.max(0, step - 1));
  };

  const primaryLabel = step === STEPS.length - 1 ? (pending ? "Reserving…" : "Reserve my date") : "Continue";
  const stepper = "flex h-13 w-13 shrink-0 items-center justify-center rounded-full border border-input bg-card text-2xl font-semibold disabled:opacity-40";

  const summary = (
    <dl className="space-y-2.5 text-sm">
      <Row label="Package" value={pkg?.name ?? "Not chosen yet"} muted={!pkg} />
      <Row label="Date" value={date ? formatDate(date) : "Not chosen yet"} muted={!date} />
      <Row label="Time" value={slot ? `${slot.label}, ${formatSlotTimes(slot.start, slot.end, slot.nextDay)}` : "Not chosen yet"} muted={!slot} />
      <Row label="Guests" value={pkg && price ? String(guests) : "Not chosen yet"} muted={!price} />
      <div className="my-3 border-t border-border" />
      <Row label="Total" value={price ? peso(price.total) : "—"} strong />
      <Row label={price?.fullPayment ? "Due now (full payment)" : `Due now (${terms.depositPercent}% deposit)`} value={price ? peso(price.depositDue) : "—"} strong accent />
      {price && !price.fullPayment && <Row label="Balance, due later" value={peso(price.balanceLater)} />}
      {pkg && <Row label="Damage deposit, refundable" value={peso(pkg.damage_deposit)} />}
      {pkg && (
        <p className="pt-1 text-xs text-muted-foreground">
          {price?.fullPayment ? "The damage deposit is" : "The balance and the damage deposit are"} due{" "}
          {dueAt ? <>by <span className="font-semibold text-foreground">{formatDateTime(dueAt)}</span></> : "24 hours before your booking starts"}.
          {date && price?.fullPayment && price.total > 0 ? ` Bookings within ${terms.fullPaymentDays} days of the date are paid in full.` : ""}
        </p>
      )}
    </dl>
  );

  return (
    <div className="mx-auto max-w-6xl px-4 pb-48 pt-6 md:px-6 lg:grid lg:grid-cols-[1fr_22rem] lg:gap-12 lg:pb-20 lg:pt-10">
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!pending) next();
        }}
      >
        <p className="eyebrow text-primary">Book</p>
        <ol className="mt-3 flex gap-1.5" aria-label="Booking steps">
          {STEPS.map((label, index) => (
            <li key={label} className="flex-1">
              <button
                type="button"
                disabled={index >= step}
                onClick={() => {
                  setError("");
                  setStep(index);
                }}
                aria-current={index === step ? "step" : undefined}
                className={cn("block w-full rounded-full py-2", index < step && "cursor-pointer")}
              >
                <span className={cn("block h-1.5 rounded-full", index <= step ? "bg-primary" : "bg-border")} />
                <span className="sr-only">Step {index + 1}: {label}{index < step ? " (done, go back)" : ""}</span>
              </button>
            </li>
          ))}
        </ol>
        <p className="mt-2 text-sm font-semibold text-muted-foreground">Step {step + 1} of {STEPS.length}</p>
        <h1 ref={headingRef} tabIndex={-1} className="display mt-1 text-[2rem] outline-none md:text-[2.75rem]">{STEPS[step]}</h1>

        <div aria-live="assertive">
          {error && <p role="alert" className="mt-5 rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-sm font-medium text-bad">{error}</p>}
        </div>

        {/* Step 1: package */}
        {step === 0 && (
          <fieldset className="mt-6">
            <legend className="sr-only">Choose a package</legend>
            {(["celebrate", "stay"] as const).map((group) => {
              const items = packages.filter((p) => p.group === group);
              if (items.length === 0) return null;
              return (
                <div key={group} className="mb-6">
                  <p className="eyebrow mb-3 text-muted-foreground">{group === "celebrate" ? "Celebrate" : "Stay"}</p>
                  <div className="space-y-3">
                    {items.map((p) => (
                      <label key={p.id} className={cn("flex cursor-pointer items-start gap-3 rounded-xl border bg-card p-4 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring", p.code === packageCode ? "border-primary ring-1 ring-primary" : "border-border")}>
                        <input type="radio" name="package" className="mt-1 h-5 w-5 shrink-0 accent-[var(--primary)]" checked={p.code === packageCode} onChange={() => choosePackage(p)} />
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-baseline justify-between gap-x-3">
                            <span className="font-semibold">{p.name}</span>
                            <span className="tabular font-semibold">{priceLabel(p)}</span>
                          </span>
                          <span className="mt-1 block text-sm text-muted-foreground">
                            {guestsLabel(p.min_guests, p.max_guests)} · {p.slots.map((s) => formatSlotTimes(s.start, s.end, s.nextDay)).join(" or ")}
                          </span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
              );
            })}
          </fieldset>
        )}

        {/* Step 2: date and time */}
        {step === 1 && pkg && (
          <div className="mt-6">
            <div className="mb-4 flex items-center justify-between">
              <button type="button" disabled={addMonths(month, -1) < firstDate.slice(0, 7)} onClick={() => setMonth(addMonths(month, -1))} className="flex h-12 w-12 items-center justify-center rounded-full border border-input bg-card disabled:opacity-30" aria-label="Previous month"><ChevronLeft /></button>
              <h2 className="display text-2xl" aria-live="polite">{formatMonth(month)}</h2>
              <button type="button" disabled={addMonths(month, 1) > lastDate.slice(0, 7)} onClick={() => setMonth(addMonths(month, 1))} className="flex h-12 w-12 items-center justify-center rounded-full border border-input bg-card disabled:opacity-30" aria-label="Next month"><ChevronRight /></button>
            </div>
            {loadError ? (
              <div className="rounded-xl border border-dashed border-input bg-card p-6 text-center">
                <p className="font-semibold">We could not load the calendar.</p>
                <Button type="button" variant="outline" className="mt-4" onClick={() => setReload((n) => n + 1)}>Try again</Button>
              </div>
            ) : (
              <div className={cn(!monthDays && "opacity-50")} aria-busy={!monthDays}>
                <CalendarGrid
                  month={month}
                  renderDay={(d) => {
                    const info = monthDays?.find((x) => x.date === d);
                    const state: DayState = info?.state ?? "closed";
                    const pickable = state === "open" || state === "some";
                    return (
                      <button
                        type="button"
                        disabled={!pickable}
                        aria-pressed={d === date}
                        onClick={() => {
                          setDate(d);
                          const free = info!.slots.filter((s) => s.available);
                          setSlotId(free.length === 1 ? free[0].id : free.some((s) => s.id === slotId) ? slotId : null);
                          setError("");
                        }}
                        className={cn(dayCellClass(state, d === date), pickable ? "cursor-pointer" : "cursor-not-allowed")}
                      >
                        {state === "closed" ? <span className="font-normal">{Number(d.slice(8))}</span> : <DayInner date={d} state={state} />}
                        <span className="sr-only">, {formatDate(d)}: {state === "some" ? "Some slots taken" : STATE_WORDS[state]}</span>
                      </button>
                    );
                  }}
                />
                {!monthDays && <p className="mt-3 text-sm text-muted-foreground" role="status">Checking availability…</p>}
              </div>
            )}
            <div className="mt-4"><CalendarLegend single /></div>

            <fieldset className="mt-8" aria-live="polite">
              <legend className="display text-2xl">{date ? formatDate(date) : "Time slots"}</legend>
              {!date ? (
                <p className="mt-2 text-muted-foreground">Choose a date to see its available time slots.</p>
              ) : !dayInfo ? (
                <p className="mt-2 text-muted-foreground">Checking availability…</p>
              ) : dayInfo.slots.filter((s) => s.available).length === 0 ? (
                <p className="mt-2 text-muted-foreground">No time slots are left on this date. Please choose another date.</p>
              ) : (
                <div className="mt-3 space-y-3">
                  {pkg.slots.filter((s) => dayInfo.slots.some((x) => x.id === s.id && x.available)).map((s) => (
                    <label key={s.id} className={cn("flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border bg-card px-4 py-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring", s.id === slotId ? "border-primary ring-1 ring-primary" : "border-border")}>
                      <input type="radio" name="slot" className="h-5 w-5 accent-[var(--primary)]" checked={s.id === slotId} onChange={() => { setSlotId(s.id); setError(""); }} />
                      <span className="flex-1 font-semibold">{s.label}</span>
                      <span className="tabular text-sm">{formatSlotTimes(s.start, s.end, s.nextDay)}</span>
                    </label>
                  ))}
                </div>
              )}
            </fieldset>
          </div>
        )}

        {/* Step 3: guests */}
        {step === 2 && pkg && (
          <div className="mt-6 space-y-6">
            <div className="rounded-xl border border-border bg-card p-5">
              <label htmlFor="guests" className="block text-sm font-semibold">How many guests?</label>
              <p className="mt-1 text-sm text-muted-foreground">{pkg.name} is for {guestsLabel(pkg.min_guests, pkg.max_guests)}.</p>
              <div className="mt-4 flex items-center justify-between gap-3">
                <button type="button" className={stepper} onClick={() => setGuests((g) => Math.max(pkg.min_guests, (Number.isFinite(g) ? g : pkg.min_guests) - 1))} disabled={guests <= pkg.min_guests} aria-label="One guest fewer">−</button>
                <input
                  id="guests" type="number" inputMode="numeric" min={pkg.min_guests} max={pkg.max_guests} step={1}
                  value={Number.isFinite(guests) && guests > 0 ? guests : ""}
                  onChange={(e) => setGuests(e.target.value === "" ? 0 : Number(e.target.value))}
                  className="tabular display h-16 w-28 rounded-lg border border-input bg-background text-center text-4xl"
                />
                <button type="button" className={stepper} onClick={() => setGuests((g) => Math.min(pkg.max_guests, Math.max(pkg.min_guests, g + 1)))} disabled={guests >= pkg.max_guests} aria-label="One guest more">+</button>
              </div>
              <p className="mt-4 text-sm" aria-live="polite">
                {price ? <>Total for {guests} guests: <span className="tabular font-semibold">{peso(price.total)}</span></> : <span className="text-bad">Enter {pkg.min_guests} to {pkg.max_guests} guests.</span>}
              </p>
            </div>
            <Field label="Occasion (optional)" htmlFor="occasion">
              <Select id="occasion" value={occasion} onChange={(e) => setOccasion(e.target.value)}>
                <option value="">Choose one</option>
                {occasions.map((o) => (<option key={o} value={o}>{o}</option>))}
              </Select>
            </Field>
          </div>
        )}

        {/* Step 4: details */}
        {step === 3 && (
          <div className="mt-6 space-y-5">
            <Field label="Your name" htmlFor="name">
              <Input id="name" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" autoCapitalize="words" maxLength={120} required />
            </Field>
            <Field label="Mobile number" htmlFor="mobile" hint="We will call or text this number about your booking.">
              <Input id="mobile" type="tel" inputMode="tel" value={mobile} onChange={(e) => setMobile(e.target.value)} autoComplete="tel" placeholder="0917 123 4567" maxLength={20} required />
            </Field>
            <Field label="Email (optional)" htmlFor="email">
              <Input id="email" type="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" autoCapitalize="none" maxLength={200} />
            </Field>
            <Field label="Notes for us (optional)" htmlFor="notes">
              <Textarea id="notes" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} />
            </Field>
            {/* Honeypot: hidden from people; bots fill it. */}
            <div aria-hidden="true" className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
              <label htmlFor="website">Website</label>
              <input id="website" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
            </div>
          </div>
        )}

        {/* Step 5: review and pay */}
        {step === 4 && pkg && price && (
          <div className="mt-6 space-y-6">
            <div className="rounded-xl border border-border bg-card p-5 lg:hidden">
              <h2 className="mb-3 font-semibold">Your booking</h2>
              {summary}
            </div>
            <div className="rounded-xl border border-border bg-card p-5 text-sm">
              <h2 className="font-semibold">Your details</h2>
              <p className="mt-2">{name}</p>
              <p className="tabular">{mobile}</p>
              {email && <p className="break-all">{email}</p>}
              <button type="button" className="mt-2 font-semibold text-primary underline underline-offset-4" onClick={() => setStep(3)}>Change</button>
            </div>
            <div className="rounded-xl bg-accent p-5 text-accent-foreground">
              <h2 className="eyebrow opacity-75">Pay by GCash</h2>
              <ol className="mt-4 space-y-4">
                <li>
                  <p className="text-sm opacity-85">1. Send exactly</p>
                  <p className="tabular display text-4xl">{peso(price.depositDue)}</p>
                  <p className="text-sm opacity-85">{price.fullPayment ? `the full amount, because your date is within ${terms.fullPaymentDays} days` : `the ${terms.depositPercent}% deposit`}</p>
                </li>
                <li>
                  <p className="text-sm opacity-85">2. To this GCash number</p>
                  <p className="flex flex-wrap items-center gap-3">
                    <span className="tabular text-2xl font-semibold">{gcash.number}</span>
                    <button
                      type="button"
                      className="h-10 rounded-full border border-white/40 px-4 text-sm font-semibold"
                      onClick={() => {
                        navigator.clipboard?.writeText(gcash.number.replace(/\s/g, "")).then(() => setCopied(true), () => {});
                      }}
                    >
                      {copied ? "Copied" : "Copy number"}
                    </button>
                  </p>
                  <p className="text-sm">Account name: <span className="font-semibold">{gcash.name}</span></p>
                </li>
                <li className="text-sm opacity-85">3. Type the reference number from your GCash receipt below.</li>
              </ol>
            </div>
            <Field label="GCash reference number" htmlFor="reference" hint="8 to 20 letters or digits, as shown on your GCash receipt.">
              <Input
                id="reference" value={reference} onChange={(e) => setReference(e.target.value)} inputMode="numeric" autoComplete="off" autoCorrect="off"
                autoCapitalize="characters" spellCheck={false} maxLength={26} className="tabular h-14 text-lg tracking-wider md:text-lg" required
              />
            </Field>
            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-card p-4">
              <input type="checkbox" className="mt-0.5 h-6 w-6 shrink-0 accent-[var(--primary)]" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
              <span className="text-sm">
                I agree to the{" "}
                <Link href="/rules" target="_blank" className="font-semibold text-primary underline underline-offset-4">house rules</Link>.
                <span className="mt-1 block text-muted-foreground">Your date is held as soon as you submit. It is confirmed once our staff verify your payment.</span>
              </span>
            </label>
          </div>
        )}

        {/* Buttons on wide screens; on phones they are pinned below. */}
        <div className="mt-10 hidden items-center gap-3 lg:flex">
          {step > 0 && <Button type="button" variant="outline" size="lg" onClick={back} disabled={pending}>Back</Button>}
          <Button type="submit" size="lg" disabled={pending}>{primaryLabel}</Button>
        </div>
        {/* Lets Enter submit the step on phones too, where the visible buttons sit outside the form. */}
        <button type="submit" className="sr-only lg:hidden" tabIndex={-1} aria-hidden="true">{primaryLabel}</button>
      </form>

      <aside className="hidden lg:block" aria-label="Your booking">
        <div className="sticky top-24 rounded-xl border border-border bg-card p-6">
          <h2 className="display mb-4 text-2xl">Your booking</h2>
          {summary}
        </div>
      </aside>

      {/* Phones: the summary and the Continue / Reserve button stay in reach of the thumb. */}
      <div className="pb-safe fixed inset-x-0 bottom-0 z-30 border-t border-border bg-background/95 px-4 pt-2 shadow-[0_-8px_24px_-16px_rgb(39_33_27/0.4)] backdrop-blur lg:hidden">
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 text-sm [&::-webkit-details-marker]:hidden">
            <span className="min-w-0">
              <span className="block truncate font-semibold">{pkg ? pkg.name : "Your booking"}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {date ? formatDate(date) : "No date yet"}{slot ? ` · ${slot.label}` : ""}{pkg && price ? ` · ${guests} guests` : ""}
              </span>
            </span>
            <span className="shrink-0 text-right">
              <span className="tabular block font-semibold">{price ? peso(price.total) : "—"}</span>
              <span className="block text-xs font-semibold text-primary underline underline-offset-2 group-open:hidden">Details</span>
              <span className="hidden text-xs font-semibold text-primary underline underline-offset-2 group-open:block">Hide</span>
            </span>
          </summary>
          <div className="max-h-[50dvh] overflow-y-auto border-t border-border py-3">{summary}</div>
        </details>
        <div className="mt-2 flex gap-2">
          {step > 0 && <Button type="button" variant="outline" className="h-13 px-5" onClick={back} disabled={pending} aria-label="Back to the previous step">Back</Button>}
          <Button type="button" className="h-13 flex-1 text-base" onClick={() => !pending && next()} disabled={pending}>
            {primaryLabel}
            {step === STEPS.length - 1 && price && !pending ? <Check width={18} height={18} /> : null}
          </Button>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, muted, strong, accent }: { label: string; value: string; muted?: boolean; strong?: boolean; accent?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className={cn("tabular text-right", muted && "text-muted-foreground", strong && "font-semibold", accent && "text-lg text-primary")}>{value}</dd>
    </div>
  );
}
