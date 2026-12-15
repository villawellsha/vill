import { requireAccess } from "@/lib/auth";
import Link from "next/link";
import { linkButton, PageTitle, primaryLink } from "@/components/admin-ui";
import { OverdueBadge, StatusBadge } from "@/components/status";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/input";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { listBookings } from "@/lib/admin";
import { formatDate, isDate } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { formatMobile, peso } from "@/lib/format";
import type { BookingStatus } from "@/lib/types";

export const metadata = { title: "Bookings" };

type Search = { status?: string; from?: string; to?: string; q?: string };
const STATUSES: BookingStatus[] = ["pending", "confirmed", "completed", "cancelled"];

export default async function BookingsPage({ searchParams }: { searchParams: Promise<Search> }) {
  await requireAccess("manage");
  const params = await searchParams;
  const status = STATUSES.includes(params.status as BookingStatus) ? (params.status as BookingStatus) : "";
  const from = params.from && isDate(params.from) ? params.from : "";
  const to = params.to && isDate(params.to) ? params.to : "";
  const q = (params.q ?? "").slice(0, 80);
  const filtered = Boolean(status || from || to || q);
  const bookings = await listBookings(await getDb(), { status, from, to, q });

  return (
    <>
      <PageTitle title="Bookings">
        <Link href="/admin/bookings/new" className={primaryLink}>New booking</Link>
      </PageTitle>
      <Card className="mb-4 p-4">
        <form method="get" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-[1.4fr_1fr_1fr_1fr_auto] lg:items-end">
          <Field label="Search" htmlFor="q" hint="Code, guest name or mobile"><Input id="q" name="q" defaultValue={q} placeholder="VW-2612-0001" /></Field>
          <Field label="Status" htmlFor="status">
            <Select id="status" name="status" defaultValue={status}>
              <option value="">All statuses</option>
              {STATUSES.map((s) => (<option key={s} value={s}>{s[0].toUpperCase() + s.slice(1)}</option>))}
            </Select>
          </Field>
          <Field label="Event from" htmlFor="from"><Input id="from" name="from" type="date" defaultValue={from} /></Field>
          <Field label="Event to" htmlFor="to"><Input id="to" name="to" type="date" defaultValue={to} /></Field>
          <div className="flex gap-2 lg:pb-0.5">
            <button type="submit" className={primaryLink + " h-10"}>Filter</button>
            {filtered && <Link href="/admin/bookings" className={linkButton + " h-10"}>Clear</Link>}
          </div>
        </form>
      </Card>

      <Card>
        {bookings.length === 0 ? (
          <EmptyState title={filtered ? "No bookings match these filters" : "No bookings yet"}>
            {filtered ? (
              <Link href="/admin/bookings" className="text-primary underline underline-offset-4">Clear the filters</Link>
            ) : (
              <p>Bookings made on the website appear here. <Link href="/admin/bookings/new" className="text-primary underline underline-offset-4">Add a staff booking</Link> for a phone or walk-in guest.</p>
            )}
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th sticky>Code</Th><Th>Event date and slot</Th><Th>Package</Th><Th>Guest</Th><Th className="text-right">Guests</Th>
                <Th className="text-right">Total</Th><Th className="text-right">Paid</Th><Th className="text-right">Balance</Th><Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {bookings.map((b) => (
                <tr key={b.id} className="hover:bg-muted/50">
                  <Td sticky><Link href={`/admin/bookings/${b.id}`} className="tabular whitespace-nowrap font-semibold text-primary underline underline-offset-4">{b.code}</Link></Td>
                  <Td className="whitespace-nowrap">{formatDate(b.event_date)}<span className="block text-xs text-muted-foreground">{b.slot_snapshot}</span></Td>
                  <Td className="min-w-40">{b.package_snapshot}</Td>
                  <Td className="whitespace-nowrap">{b.customer_name}<span className="tabular block text-xs text-muted-foreground">{formatMobile(b.mobile)}</span></Td>
                  <Td className="tabular text-right">{b.guests}</Td>
                  <Td className="tabular text-right">{peso(b.price_total)}</Td>
                  <Td className="tabular text-right">{peso(b.money.paid)}</Td>
                  <Td className="tabular text-right font-semibold">{peso(b.money.balance)}</Td>
                  <Td><span className="flex items-center gap-1.5"><StatusBadge status={b.status} />{b.overdue && <OverdueBadge />}</span></Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      <p className="mt-3 text-xs text-muted-foreground">{bookings.length} booking{bookings.length === 1 ? "" : "s"}. Soonest event first, then past bookings.</p>
    </>
  );
}
