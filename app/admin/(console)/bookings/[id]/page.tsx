import { requireAccess } from "@/lib/auth";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { PageTitle } from "@/components/admin-ui";
import { OverdueBadge, PaymentBadge, StatusBadge } from "@/components/status";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { getBooking, manilaNow } from "@/lib/admin";
import { formatDateTime, formatSpan, formatStamp } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { formatMobile, peso } from "@/lib/format";
import { KIND_LABEL } from "@/lib/payments";
import { asOfLabel } from "@/lib/suite/cache";
import { suite } from "@/lib/suite-app";
import { pesoCentavos, readSuppliesUsed } from "@/lib/suite-reads";
import { allowedActions } from "@/lib/status";
import type { Hall } from "@/lib/types";
import {
  cancelBookingAction, completeBookingAction, recordPaymentAction, rejectPaymentAction, saveNotesAction, verifyPaymentAction,
} from "../../actions";
import { RenewLink } from "./renew-link";

export const metadata = { title: "Booking" };

export default async function BookingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  await requireAccess("manage");
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  const db = await getDb();
  const b = await getBooking(db, id);
  if (!b) notFound();
  const hall = b.hall_id ? await db.get<Hall>("select * from halls where id = $1", [b.hall_id]) : undefined;
  // SPEC-07 section 6.2: what the stockroom recorded against this booking. Only the code is sent; never fails the page.
  const supplies = b.status === "pending" ? ({ state: "off" } as const) : await readSuppliesUsed(suite, b.code);
  const enquiry = await db.get<{ id: number }>("select id from enquiries where booking_id = $1 order by id limit 1", [b.id]);
  const actions = allowedActions(b.status);
  const started = manilaNow() >= b.start_at;
  const m = b.money;
  const fact = (label: string, value: React.ReactNode) => (
    <div><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-medium">{value}</dd></div>
  );

  return (
    <>
      <p className="mb-2 text-sm"><Link href="/admin/bookings" className="text-primary underline underline-offset-4">← All bookings</Link></p>
      <PageTitle title={`Booking ${b.code}`}>
        <StatusBadge status={b.status} />
        {b.overdue && <OverdueBadge />}
      </PageTitle>

      <div className="grid gap-5 lg:grid-cols-[1.5fr_1fr] [&>*]:min-w-0">
        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Booking</CardTitle></CardHeader>
            <CardContent>
              <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
                {fact("Package", b.package_snapshot)}
                {fact("Time slot", b.slot_snapshot)}
                {fact("Date and time", formatSpan(b.start_at, b.end_at))}
                {fact("Guests", b.guests)}
                {fact("Spaces", [hall?.name, b.rooms_needed ? `${b.rooms_needed} guest room${b.rooms_needed === 1 ? "" : "s"}` : null].filter(Boolean).join(" and ") || "No hall or room")}
                {fact("Occasion", b.occasion ?? "Not given")}
                {fact("Guest", b.customer_name)}
                {fact("Mobile", <a className="tabular text-primary underline underline-offset-4" href={`tel:${b.mobile}`}>{formatMobile(b.mobile)}</a>)}
                {fact("Email", b.email ? <a className="break-all text-primary underline underline-offset-4" href={`mailto:${b.email}`}>{b.email}</a> : "Not given")}
                {fact("Source", b.source === "online" ? "Website" : b.staff_name ? `Staff (${b.staff_name})` : "Staff")}
                {fact("Booked", formatStamp(b.created_at))}
                {fact("Last change", formatStamp(b.updated_at))}
              </dl>
              {b.notes && <p className="mt-4 rounded-md bg-muted px-3 py-2"><span className="text-xs font-semibold text-muted-foreground">Guest&apos;s note: </span>{b.notes}</p>}
              {enquiry && <p className="mt-3 text-xs text-muted-foreground">Started from a website enquiry. <Link href="/admin/enquiries?status=booked" className="text-primary underline underline-offset-4">See booked enquiries</Link></p>}
              {b.status === "cancelled" && <p className="mt-4 rounded-md border border-bad/30 bg-bad-soft px-3 py-2 text-bad"><span className="font-semibold">Cancelled: </span>{b.cancel_reason}</p>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Payments</CardTitle></CardHeader>
            {b.payments.length === 0 ? (
              <EmptyState title="No payments yet">Record one with the form below.</EmptyState>
            ) : (
              <Table>
                <thead><tr><Th>For</Th><Th className="text-right">Amount</Th><Th>Method and reference</Th><Th>When</Th><Th>Status</Th><Th><span className="sr-only">Actions</span></Th></tr></thead>
                <tbody>
                  {b.payments.map((p) => (
                    <tr key={p.id}>
                      <Td className="whitespace-nowrap font-medium">{KIND_LABEL[p.kind]}{p.note && <span className="block max-w-56 whitespace-normal text-xs font-normal text-muted-foreground">{p.note}</span>}</Td>
                      <Td className="tabular text-right font-semibold">{peso(p.amount)}</Td>
                      <Td className="whitespace-nowrap">{p.method === "gcash" ? "GCash" : "Cash"}{p.reference && <span className="tabular block text-xs">{p.reference}</span>}</Td>
                      <Td className="whitespace-nowrap text-xs">{formatStamp(p.created_at)}</Td>
                      <Td><PaymentBadge status={p.status} /></Td>
                      <Td>
                        {p.status === "submitted" && (
                          <span className="flex gap-2">
                            <ActionForm action={verifyPaymentAction}>
                              <input type="hidden" name="paymentId" value={p.id} />
                              <SubmitButton size="xs" pendingText="…">Verify</SubmitButton>
                            </ActionForm>
                            <ActionForm action={rejectPaymentAction} confirm={`Reject this ${peso(p.amount)} payment?${b.status === "pending" && b.payments[0].id === p.id ? " This is the booking's first payment: the booking will be cancelled and the date freed." : ""}`}>
                              <input type="hidden" name="paymentId" value={p.id} />
                              <SubmitButton size="xs" variant="outline" pendingText="…">Reject</SubmitButton>
                            </ActionForm>
                          </span>
                        )}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </Table>
            )}
            <CardContent className="border-t border-border">
              <h3 className="mb-1 font-semibold">Record a payment</h3>
              <p className="mb-3 text-xs text-muted-foreground">Counts at once. A verified payment cannot be edited: to correct one, record a new entry (for example a refund).</p>
              <ActionForm action={recordPaymentAction} resetOnSuccess className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <input type="hidden" name="bookingId" value={b.id} />
                <Field label="For" htmlFor="kind">
                  <Select id="kind" name="kind" defaultValue={m.balance > 0 ? "balance" : "damage_deposit"}>
                    {(Object.keys(KIND_LABEL) as (keyof typeof KIND_LABEL)[]).map((k) => (<option key={k} value={k}>{KIND_LABEL[k]}</option>))}
                  </Select>
                </Field>
                <Field label="Amount (₱)" htmlFor="amount"><Input id="amount" name="amount" inputMode="numeric" required placeholder={m.balance > 0 ? String(m.balance) : ""} /></Field>
                <Field label="Method" htmlFor="method">
                  <Select id="method" name="method" defaultValue="cash"><option value="cash">Cash</option><option value="gcash">GCash</option></Select>
                </Field>
                <Field label="GCash reference" htmlFor="reference" hint="Needed for GCash"><Input id="reference" name="reference" autoComplete="off" /></Field>
                <Field label="Note" htmlFor="note" className="sm:col-span-2 lg:col-span-3"><Input id="note" name="note" maxLength={300} placeholder="For example: kept ₱500 for a broken glass" /></Field>
                <div className="flex items-end"><SubmitButton className="h-10 w-full">Record payment</SubmitButton></div>
              </ActionForm>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-5">
          <Card>
            <CardHeader><CardTitle>Money</CardTitle></CardHeader>
            <CardContent>
              <dl className="space-y-1.5">
                <div className="flex justify-between"><dt>Total</dt><dd className="tabular font-semibold">{peso(b.price_total)}</dd></div>
                <div className="flex justify-between text-muted-foreground"><dt>Due to reserve</dt><dd className="tabular">{peso(b.deposit_due)}</dd></div>
                <div className="flex justify-between"><dt>Paid (verified)</dt><dd className="tabular font-semibold">{peso(m.paid)}</dd></div>
                {m.awaitingPrice > 0 && <div className="flex justify-between text-warn"><dt>Waiting to be verified</dt><dd className="tabular">{peso(m.awaitingPrice)}</dd></div>}
                <div className="flex justify-between border-t border-border pt-1.5 text-base"><dt className="font-semibold">Balance</dt><dd className="tabular font-semibold">{peso(m.balance)}</dd></div>
              </dl>
              <h3 className="mb-1.5 mt-5 font-semibold">Damage deposit</h3>
              <dl className="space-y-1.5">
                <div className="flex justify-between"><dt>Required</dt><dd className="tabular">{peso(b.damage_deposit)}</dd></div>
                <div className="flex justify-between"><dt>Collected</dt><dd className="tabular">{peso(m.damageHeld + m.damageReturned)}</dd></div>
                <div className="flex justify-between"><dt>Returned</dt><dd className="tabular">{peso(m.damageReturned)}</dd></div>
                <div className="flex justify-between border-t border-border pt-1.5"><dt className="font-semibold">Held now</dt><dd className="tabular font-semibold">{peso(m.damageHeld)}</dd></div>
              </dl>
              <p className={`mt-4 text-xs ${b.overdue ? "font-semibold text-bad" : "text-muted-foreground"}`}>Balance and damage deposit due by {formatDateTime(m.dueAt)}.</p>
            </CardContent>
          </Card>

          {supplies.state !== "off" && (
            <Card data-testid="supplies-used">
              <CardHeader><CardTitle>Supplies used</CardTitle></CardHeader>
              <CardContent>
                {supplies.state === "down" ? (
                  <p role="status" className="rounded-md border border-warn/30 bg-warn-soft px-3 py-2 text-sm text-warn">The inventory system did not answer, so supplies used cannot be shown right now. Nothing is wrong with this booking.</p>
                ) : (
                  <>
                    <p className="flex items-baseline justify-between gap-3">
                      <span>Supplies used:</span>
                      <span className="tabular text-lg font-semibold">{supplies.state === "ok" ? pesoCentavos(supplies.centavos) : "₱0.00"}</span>
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      From inventory.{" "}
                      {supplies.state === "none" ? "Nothing has been recorded against this booking yet." : (
                        <>
                          {supplies.movements} {supplies.movements === 1 ? "use" : "uses"} recorded.{" "}
                          {supplies.url && <a href={supplies.url} className="text-primary underline underline-offset-4">See them in inventory</a>}
                        </>
                      )}
                    </p>
                    {supplies.stale && <p role="status" className="mt-2 rounded-md border border-warn/30 bg-warn-soft px-3 py-1.5 text-xs text-warn">The inventory system did not answer. Showing the figure as of {asOfLabel(supplies.asOf)}.</p>}
                  </>
                )}
              </CardContent>
            </Card>
          )}

          <Card>
            <CardHeader><CardTitle>Status</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              {actions.length === 0 && <p className="text-muted-foreground">This booking is {b.status}. That is final.</p>}
              {b.status === "pending" && <p className="text-muted-foreground">Verify the first payment to confirm this booking, or reject it to cancel and free the date.</p>}
              {actions.includes("complete") && (
                <ActionForm action={completeBookingAction}>
                  <input type="hidden" name="bookingId" value={b.id} />
                  <SubmitButton disabled={!started} className="w-full">Mark completed</SubmitButton>
                  {!started && <p className="mt-1.5 text-xs text-muted-foreground">Allowed once the booking has started ({formatDateTime(b.start_at)}).</p>}
                </ActionForm>
              )}
              {actions.includes("cancel") && (
                <ActionForm action={cancelBookingAction} confirm={`Cancel booking ${b.code}? This frees the hall and rooms at once and cannot be undone.`}>
                  <input type="hidden" name="bookingId" value={b.id} />
                  <Field label="Reason for cancelling" htmlFor="reason"><Input id="reason" name="reason" required maxLength={300} /></Field>
                  <SubmitButton variant="destructive" className="mt-2 w-full">Cancel booking</SubmitButton>
                  <p className="mt-1.5 text-xs text-muted-foreground">Payments are kept. Record any refund or credit as a new payment.</p>
                </ActionForm>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Internal notes</CardTitle></CardHeader>
            <CardContent>
              <ActionForm action={saveNotesAction}>
                <input type="hidden" name="bookingId" value={b.id} />
                <label htmlFor="notes" className="sr-only">Internal notes</label>
                <Textarea id="notes" name="notes" defaultValue={b.admin_notes ?? ""} maxLength={2000} placeholder="Only staff see these." />
                <SubmitButton variant="outline" size="sm" className="mt-2">Save notes</SubmitButton>
              </ActionForm>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle>Guest link</CardTitle></CardHeader>
            <CardContent>
              <p className="mb-3 text-xs text-muted-foreground">The guest opens their booking page with a secret link. It cannot be shown again, but you can make a new one to send them.</p>
              <RenewLink bookingId={b.id} />
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
