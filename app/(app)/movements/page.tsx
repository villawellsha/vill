import Link from "next/link";
import { MovementTable } from "@/components/movement-table";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/table";
import { requireSession } from "@/lib/auth";
import { bookingRef } from "@/lib/bookings";
import { PURPOSES, SHOP_SALE } from "@/lib/constants";
import { formatCentavos, valueCentavos } from "@/lib/qty";
import { isDate } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { listMovements, PAGE_SIZE } from "@/lib/movements";

export const metadata = { title: "Movements" };

type Search = { item?: string; type?: string; purpose?: string; from?: string; to?: string; page?: string; booking?: string };
const ALL_PURPOSES = [...PURPOSES, SHOP_SALE];

export default async function MovementsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const actor = await requireSession();
  const sp = await searchParams;
  const db = await getDb();
  const filters = {
    itemId: Number(sp.item) || undefined,
    type: sp.type || undefined,
    purpose: ALL_PURPOSES.some((p) => p.code === sp.purpose) ? sp.purpose : undefined,
    // ?booking=VW-…: the uses recorded for one booking (the booking system links here, SPEC-07 6.2).
    booking: sp.booking && /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(sp.booking) ? sp.booking : undefined,
    from: sp.from && isDate(sp.from) ? sp.from : undefined,
    to: sp.to && isDate(sp.to) ? sp.to : undefined,
    page: Number(sp.page) || 1,
  };
  const [result, items] = await Promise.all([
    listMovements(db, actor.role, filters),
    db.all<{ id: number; sku: string; name: string }>("select id, sku, name from items order by name"),
  ]);
  const filtered = Boolean(filters.itemId || filters.type || filters.purpose || filters.from || filters.to || filters.booking);
  const booking = filters.booking ? await bookingRef(db, filters.booking) : undefined;
  // The peso total is an owner figure: staff never receive it.
  const bookingTotal =
    filters.booking && actor.role === "owner"
      ? (await db.all<{ qty_delta: number; unit_cost: number | null }>("select qty_delta, unit_cost from movements where type = 'use' and booking_code = $1", [filters.booking]))
          .reduce((sum, m) => sum + valueCentavos(Math.abs(m.qty_delta), m.unit_cost ?? 0), 0)
      : null;
  const pageLink = (page: number) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries({ item: sp.item, type: sp.type, purpose: sp.purpose, from: sp.from, to: sp.to, booking: filters.booking })) if (value) params.set(key, value);
    params.set("page", String(page));
    return `/movements?${params}`;
  };
  const first = result.total === 0 ? 0 : (result.page - 1) * PAGE_SIZE + 1;

  return (
    <>
      <PageHeader title="Movements" description="The ledger: every receipt, use and adjustment, newest first. Entries are never edited or deleted." />
      {filters.booking && (
        <p className="mb-4 rounded-md border border-blue-300 bg-blue-50 px-3 py-2 text-sm text-blue-900" data-testid="booking-filter">
          <span className="font-semibold">Supplies recorded for booking {filters.booking}</span>
          {booking ? ` (${[booking.package, booking.date].filter(Boolean).join(", ")}; from the booking system)` : " (the booking system has not told this system about that code)"}
          {bookingTotal !== null && <>: <span className="font-semibold tabular" data-testid="booking-total">{formatCentavos(bookingTotal)}</span></>}.{" "}
          <Link href="/movements" className="underline underline-offset-2">Show all movements</Link>
        </p>
      )}
      <form method="get" className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-6 md:items-end">
        <div className="col-span-2">
          <label htmlFor="item" className="mb-1 block text-xs font-medium">Item</label>
          <Select id="item" name="item" defaultValue={sp.item ?? ""}>
            <option value="">All items</option>
            {items.map((i) => (
              <option key={i.id} value={i.id}>{i.name} ({i.sku})</option>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="type" className="mb-1 block text-xs font-medium">Type</label>
          <Select id="type" name="type" defaultValue={sp.type ?? ""}>
            <option value="">All types</option>
            <option value="receive">Receive</option>
            <option value="use">Use</option>
            <option value="adjust">Adjust</option>
          </Select>
        </div>
        <div>
          <label htmlFor="purpose" className="mb-1 block text-xs font-medium">Purpose</label>
          <Select id="purpose" name="purpose" defaultValue={sp.purpose ?? ""}>
            <option value="">All purposes</option>
            {ALL_PURPOSES.map((p) => (
              <option key={p.code} value={p.code}>{p.label}</option>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="from" className="mb-1 block text-xs font-medium">From</label>
          <Input id="from" name="from" type="date" defaultValue={filters.from ?? ""} />
        </div>
        <div>
          <label htmlFor="to" className="mb-1 block text-xs font-medium">To</label>
          <Input id="to" name="to" type="date" defaultValue={filters.to ?? ""} />
        </div>
        {filters.booking && <input type="hidden" name="booking" value={filters.booking} />}
        <div className="col-span-2 flex gap-2 md:col-span-6">
          <button type="submit" className={buttonVariants({ variant: "secondary" })}>Filter</button>
          {filtered && <Link href="/movements" className={buttonVariants({ variant: "ghost" })}>Clear</Link>}
        </div>
      </form>
      <Card>
        {result.rows.length === 0 ? (
          filtered ? (
            <EmptyState title="No movements match these filters">
              <Link href="/movements" className="text-primary underline underline-offset-4">Clear the filters</Link>
            </EmptyState>
          ) : (
            <EmptyState title="The ledger is empty">
              Nothing has been posted yet. <Link href="/receive" className="text-primary underline underline-offset-4">Receive the first supplies</Link> to start it.
            </EmptyState>
          )
        ) : (
          <MovementTable rows={result.rows} showCost={actor.role === "owner"} />
        )}
      </Card>
      {result.total > 0 && (
        <nav aria-label="Pages" className="mt-3 flex flex-wrap items-center justify-between gap-2 text-sm">
          <p className="text-muted-foreground">
            {first}–{first + result.rows.length - 1} of {result.total} · page {result.page} of {result.pages}
          </p>
          <div className="flex gap-2">
            {result.page > 1 ? (
              <Link href={pageLink(result.page - 1)} className={buttonVariants({ variant: "outline", size: "sm" })}>Newer</Link>
            ) : (
              <span className={buttonVariants({ variant: "outline", size: "sm", className: "pointer-events-none opacity-50" })} aria-disabled="true">Newer</span>
            )}
            {result.page < result.pages ? (
              <Link href={pageLink(result.page + 1)} className={buttonVariants({ variant: "outline", size: "sm" })}>Older</Link>
            ) : (
              <span className={buttonVariants({ variant: "outline", size: "sm", className: "pointer-events-none opacity-50" })} aria-disabled="true">Older</span>
            )}
          </div>
        </nav>
      )}
    </>
  );
}
