import Link from "next/link";
import { StatusBadge } from "@/components/status";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { requireSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { formatDate, formatDateTime, peso } from "@/lib/format";
import { getDashboard } from "@/lib/orders";
import { PAYMENT_LABEL } from "@/lib/types";

export default async function DashboardPage() {
  await requireSession();
  const db = await getDb();
  const d = await getDashboard(db);
  const hasProducts = !!(await db.get("select 1 as found from products limit 1"));
  const counted = d.todayOrders.filter((o) => o.status !== "cancelled").length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold">Dashboard</h1>
        <p className="text-sm text-muted-foreground">Today is {formatDate(new Date().toISOString())}, Manila time.</p>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent>
            <p className="text-sm text-muted-foreground">Orders today</p>
            <p className="tabular mt-1 text-3xl font-semibold" data-stat="orders-today">{d.todayOrders.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <p className="text-sm text-muted-foreground">Revenue today</p>
            <p className="tabular mt-1 text-3xl font-semibold" data-stat="revenue-today">{peso(d.todayRevenue)}</p>
            <p className="text-xs text-muted-foreground">
              From {counted} order{counted === 1 ? "" : "s"}. Cancelled orders are left out.
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <p className="text-sm text-muted-foreground">Waiting to be confirmed</p>
            <p className="tabular mt-1 text-3xl font-semibold" data-stat="new-orders">{d.newCount}</p>
            {d.newCount > 0 && (
              <Link href="/admin/orders?status=new" className="text-sm underline underline-offset-4">
                Open new orders
              </Link>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Today&apos;s orders</CardTitle>
          <Link href="/admin/orders" className="text-sm underline underline-offset-4">
            All orders
          </Link>
        </CardHeader>
        {d.todayOrders.length === 0 ? (
          <EmptyState title="No orders yet today">
            <p>New orders appear here as soon as a customer checks out.</p>
            <Link href="/" className={buttonVariants({ variant: "outline", size: "sm", className: "mt-3" })}>
              View the store
            </Link>
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Code</Th>
                <Th>Time</Th>
                <Th>Customer</Th>
                <Th>Payment</Th>
                <Th className="text-right">Total</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {d.todayOrders.map((o) => (
                <tr key={o.id}>
                  <Td>
                    <Link href={`/admin/orders/${o.code}`} className="tabular whitespace-nowrap font-medium underline underline-offset-4">
                      {o.code}
                    </Link>
                  </Td>
                  <Td className="whitespace-nowrap">{formatDateTime(o.created_at)}</Td>
                  <Td>{o.customer_name}</Td>
                  <Td>{PAYMENT_LABEL[o.payment_method]}</Td>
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

      <Card>
        <CardHeader>
          <CardTitle>Low stock</CardTitle>
          <Link href="/admin/settings" className="text-sm underline underline-offset-4">
            Change the low-stock level
          </Link>
        </CardHeader>
        {d.lowStock.length === 0 ? (
          <EmptyState title={hasProducts ? "Nothing is running low" : "No products yet"}>
            {hasProducts ? (
              <p>Variants at or below the low-stock level are listed here.</p>
            ) : (
              <>
                <p>Add your first product to start selling.</p>
                <Link href="/admin/products/new" className={buttonVariants({ size: "sm", className: "mt-3" })}>
                  Add a product
                </Link>
              </>
            )}
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Product</Th>
                <Th>Variant</Th>
                <Th className="text-right">Left</Th>
              </tr>
            </thead>
            <tbody>
              {d.lowStock.map((v) => (
                <tr key={v.variant_id} data-low-stock-row>
                  <Td>
                    <Link href={`/admin/products/${v.product_id}`} className="underline underline-offset-4">
                      {v.product_name}
                    </Link>
                  </Td>
                  <Td>{v.variant_name}</Td>
                  <Td className={`tabular text-right font-semibold ${v.stock === 0 ? "text-red-700" : ""}`}>{v.stock === 0 ? "Sold out" : v.stock}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
