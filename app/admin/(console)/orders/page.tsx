import type { Metadata } from "next";
import Link from "next/link";
import { StatusBadge } from "@/components/status";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { requireArea } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { formatDateTime, peso } from "@/lib/format";
import { listOrders, ORDER_STATUSES } from "@/lib/orders";
import { PAYMENT_LABEL, STATUS_LABEL } from "@/lib/types";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Orders" };

type Params = { status?: string | string[]; q?: string | string[] };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Params> }) {
  await requireArea("orders");
  const raw = await searchParams;
  const status = (ORDER_STATUSES as string[]).includes(one(raw.status)) ? one(raw.status) : "";
  const q = one(raw.q).trim().slice(0, 80);
  const db = await getDb();
  const orders = await listOrders(db, { status, q });
  const any = orders.length > 0 || !!(await db.get("select 1 as found from orders limit 1"));
  const url = (nextStatus: string) => {
    const params = new URLSearchParams();
    if (nextStatus) params.set("status", nextStatus);
    if (q) params.set("q", q);
    const query = params.toString();
    return query ? `/admin/orders?${query}` : "/admin/orders";
  };

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">Orders</h1>
      <div className="flex flex-wrap items-center gap-3">
        <nav aria-label="Filter by status" className="no-scrollbar -mx-4 flex gap-1 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          {(["", ...ORDER_STATUSES] as const).map((s) => (
            <Link
              key={s || "all"}
              href={url(s)}
              aria-current={status === s ? "true" : undefined}
              className={cn("inline-flex h-9 shrink-0 items-center rounded-md border px-3 text-sm", status === s ? "border-secondary bg-secondary text-secondary-foreground" : "border-border bg-card hover:bg-muted")}
            >
              {s ? STATUS_LABEL[s] : "All"}
            </Link>
          ))}
        </nav>
        <form action="/admin/orders" role="search" className="flex w-full gap-2 sm:ml-auto sm:w-auto">
          {status && <input type="hidden" name="status" value={status} />}
          <label htmlFor="order-search" className="sr-only">
            Search by code, name or mobile
          </label>
          <Input id="order-search" name="q" type="search" defaultValue={q} placeholder="Code, name or mobile" className="h-9 sm:w-60" />
          <Button type="submit" variant="outline" size="sm">
            Search
          </Button>
        </form>
      </div>

      <Card>
        {orders.length === 0 ? (
          any ? (
            <EmptyState title="No orders match">
              <p>Try another status or a shorter search.</p>
              <Link href="/admin/orders" className={buttonVariants({ variant: "outline", size: "sm", className: "mt-3" })}>
                Show all orders
              </Link>
            </EmptyState>
          ) : (
            <EmptyState title="No orders yet">
              <p>Orders appear here the moment a customer checks out. Place a test order to see how it looks.</p>
              <Link href="/shop" className={buttonVariants({ variant: "outline", size: "sm", className: "mt-3" })}>
                Open the shop
              </Link>
            </EmptyState>
          )
        ) : (
          <Table>
            <thead>
              <tr>
                <Th sticky>Code</Th>
                <Th>Date</Th>
                <Th>Customer</Th>
                <Th>City</Th>
                <Th>Payment</Th>
                <Th className="text-right">Total</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {orders.map((o) => (
                <tr key={o.id} data-order-row={o.code} className="hover:bg-muted/40">
                  <Td sticky>
                    <Link href={`/admin/orders/${o.code}`} className="tabular whitespace-nowrap underline underline-offset-4">
                      {o.code}
                    </Link>
                  </Td>
                  <Td className="whitespace-nowrap">{formatDateTime(o.created_at)}</Td>
                  <Td className="whitespace-nowrap">{o.customer_name}</Td>
                  <Td className="whitespace-nowrap">{o.city}</Td>
                  <Td className="whitespace-nowrap">{PAYMENT_LABEL[o.payment_method]}</Td>
                  <Td className="tabular text-right">{peso(o.total)}</Td>
                  <Td>
                    <StatusBadge status={o.status} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
      {orders.length > 0 && (
        <p className="text-sm text-muted-foreground">
          {orders.length} order{orders.length === 1 ? "" : "s"}, newest first.
        </p>
      )}
    </div>
  );
}
