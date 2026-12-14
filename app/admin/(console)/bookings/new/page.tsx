import { randomUUID } from "node:crypto";
import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { linkButton, PageTitle, primaryLink } from "@/components/admin-ui";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/table";
import { site } from "@/content/site";
import { dayAvailability } from "@/lib/availability";
import { formatDate, formatSlotTimes, isDate, manilaToday } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { guestsLabel } from "@/lib/format";
import { priceLabel } from "@/lib/pricing";
import { getSettings } from "@/lib/settings";
import { createStaffBookingAction } from "../../actions";

export const metadata = { title: "New booking" };

export default async function NewBookingPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const params = await searchParams;
  const db = await getDb();
  const today = manilaToday();
  const date = params.date && isDate(params.date) ? params.date : today;
  const day = await dayAvailability(db, date, { today, staff: true });
  const settings = await getSettings(db);
  const anyFree = day.packages.some((p) => p.anyFree);

  return (
    <>
      <PageTitle title="New staff booking" />
      {day.packages.length === 0 ? (
        <Card className="border-dashed">
          <EmptyState title="There are no packages to book">
            <p>Add a package with at least one time slot first, or run the seed to load the villa&apos;s six packages.</p>
            <Link href="/admin/packages" className={`${primaryLink} mt-4`}>Go to packages</Link>
          </EmptyState>
        </Card>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[1fr_1.4fr] [&>*]:min-w-0">
          <div className="space-y-5">
            <Card>
              <CardHeader><CardTitle>1. Date</CardTitle></CardHeader>
              <CardContent>
                <form method="get" className="flex items-end gap-2">
                  <Field label="Booking date" htmlFor="pick-date" className="flex-1"><Input id="pick-date" name="date" type="date" defaultValue={date} required /></Field>
                  <button type="submit" className={linkButton + " h-10"}>Check this date</button>
                </form>
                <p className="mt-2 text-xs text-muted-foreground">Staff bookings may use today and past dates. The limit of {settings.maxDaysAhead} days ahead still applies.</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle>{formatDate(date)}</CardTitle></CardHeader>
              <CardContent>
                <ul className="space-y-3">
                  {day.packages.map(({ pkg, slots }) => (
                    <li key={pkg.id}>
                      <p className="font-semibold">{pkg.name} <span className="font-normal text-muted-foreground">· {priceLabel(pkg)} · {guestsLabel(pkg.min_guests, pkg.max_guests)}</span></p>
                      <ul className="mt-1 space-y-0.5 text-sm">
                        {slots.map(({ slot, available, reason }) => (
                          <li key={slot.id} className="flex justify-between gap-3">
                            <span className="tabular">{slot.label}, {formatSlotTimes(slot.start_time, slot.end_time, slot.ends_next_day)}</span>
                            <span className={available ? "font-semibold text-ok" : "font-semibold text-bad"}>
                              {available ? "✓ Free" : reason === "hall" ? "✕ Hall taken" : reason === "rooms" ? "✕ Rooms full" : reason === "block" ? "✕ Blocked" : "✕ Not bookable"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader><CardTitle>2. Booking for {formatDate(date)}</CardTitle></CardHeader>
            <CardContent>
              {!anyFree ? (
                <p className="text-muted-foreground">Nothing is free on this date. Choose another date on the left.</p>
              ) : (
                <ActionForm action={createStaffBookingAction} className="grid gap-3 sm:grid-cols-2">
                  <input type="hidden" name="date" value={date} />
                  <input type="hidden" name="idempotencyKey" value={randomUUID()} />
                  <Field label="Package and time slot" htmlFor="slotId" className="sm:col-span-2">
                    <Select id="slotId" name="slotId" required defaultValue="">
                      <option value="" disabled>Choose one</option>
                      {day.packages.map(({ pkg, slots }) => (
                        <optgroup key={pkg.id} label={pkg.name}>
                          {slots.map(({ slot, available }) => (
                            <option key={slot.id} value={slot.id} disabled={!available}>
                              {pkg.name} · {slot.label}, {formatSlotTimes(slot.start_time, slot.end_time, slot.ends_next_day)}{available ? "" : " (taken)"}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Guests" htmlFor="guests" hint="Within the package's limits"><Input id="guests" name="guests" inputMode="numeric" required /></Field>
                  <Field label="Occasion" htmlFor="occasion">
                    <Select id="occasion" name="occasion" defaultValue="">
                      <option value="">Not given</option>
                      {site.occasions.map((o) => (<option key={o} value={o}>{o}</option>))}
                    </Select>
                  </Field>
                  <Field label="Guest name" htmlFor="name"><Input id="name" name="name" required maxLength={120} autoComplete="off" /></Field>
                  <Field label="Mobile" htmlFor="mobile"><Input id="mobile" name="mobile" type="tel" required placeholder="0917 123 4567" autoComplete="off" /></Field>
                  <Field label="Email (optional)" htmlFor="email" className="sm:col-span-2"><Input id="email" name="email" type="email" autoComplete="off" /></Field>
                  <Field label="Notes (optional)" htmlFor="notes" className="sm:col-span-2"><Textarea id="notes" name="notes" maxLength={1000} className="min-h-16" /></Field>
                  <Field label="First payment" htmlFor="method" hint={`The ${settings.depositPercent}% deposit, or the full amount when the date is within ${settings.fullPaymentDays} days. The amount is worked out from the package price.`}>
                    <Select id="method" name="method" defaultValue="cash">
                      <option value="cash">Cash (received now)</option>
                      <option value="gcash">GCash</option>
                    </Select>
                  </Field>
                  <Field label="GCash reference" htmlFor="reference" hint="Needed for GCash"><Input id="reference" name="reference" autoComplete="off" /></Field>
                  <label className="flex items-start gap-2 sm:col-span-2">
                    <input type="checkbox" name="confirmNow" className="mt-1 h-4 w-4 accent-[var(--primary)]" />
                    <span>Save as confirmed straight away <span className="block text-xs text-muted-foreground">Tick when you have already checked the GCash payment. A cash payment always confirms the booking. Left unticked, a GCash booking waits as pending until its payment is verified.</span></span>
                  </label>
                  <div className="sm:col-span-2"><SubmitButton pendingText="Saving…">Save booking</SubmitButton></div>
                </ActionForm>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </>
  );
}
