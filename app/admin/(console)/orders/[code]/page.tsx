import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { StatusBadge } from "@/components/status";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Label, Textarea } from "@/components/ui/input";
import { Table, Td, Th } from "@/components/ui/table";
import { requireArea } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { formatDateTime, peso } from "@/lib/format";
import { allowedActions, getOrderByCode, TRANSITIONS } from "@/lib/orders";
import { PAYMENT_LABEL, REGION_LABEL } from "@/lib/types";
import { saveOrderNotes } from "../actions";
import { StatusActions } from "./status-actions";

type Props = { params: Promise<{ code: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `Order ${(await params).code}` };
}

export default async function OrderPage({ params }: Props) {
  await requireArea("orders");
  const { code } = await params;
  const order = await getOrderByCode(await getDb(), code);
  if (!order) notFound();
  const actions = allowedActions(order.status);

  return (
    <div className="space-y-4">
      <Link href="/admin/orders" className="text-sm underline underline-offset-4">
        ← All orders
      </Link>
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="tabular text-xl font-semibold">{order.code}</h1>
        <span data-order-status={order.status}>
          <StatusBadge status={order.status} />
        </span>
        <span className="text-sm text-muted-foreground">Placed {formatDateTime(order.created_at)}</span>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.4fr_1fr]">
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Items</CardTitle>
            </CardHeader>
            <Table>
              <thead>
                <tr>
                  <Th>Product</Th>
                  <Th>Variant</Th>
                  <Th className="text-right">Price</Th>
                  <Th className="text-right">Qty</Th>
                  <Th className="text-right">Amount</Th>
                </tr>
              </thead>
              <tbody>
                {order.items.map((item) => (
                  <tr key={item.id} data-order-item>
                    <Td>{item.name_snapshot}</Td>
                    <Td>{item.variant_snapshot}</Td>
                    <Td className="tabular text-right">{peso(item.price_snapshot)}</Td>
                    <Td className="tabular text-right">{item.qty}</Td>
                    <Td className="tabular text-right">{peso(item.price_snapshot * item.qty)}</Td>
                  </tr>
                ))}
              </tbody>
            </Table>
            <CardContent>
              <dl className="ml-auto max-w-xs space-y-1 text-sm">
                <div className="flex justify-between">
                  <dt>Subtotal</dt>
                  <dd className="tabular" data-subtotal>{peso(order.subtotal)}</dd>
                </div>
                <div className="flex justify-between">
                  <dt>Shipping ({REGION_LABEL[order.region_group]})</dt>
                  <dd className="tabular" data-shipping>{order.shipping_fee === 0 ? "Free" : peso(order.shipping_fee)}</dd>
                </div>
                <div className="flex justify-between border-t border-border pt-1 text-base font-semibold">
                  <dt>Total</dt>
                  <dd className="tabular" data-total>{peso(order.total)}</dd>
                </div>
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">Names and prices are as they were when the order was placed.</p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Internal notes</CardTitle>
            </CardHeader>
            <CardContent>
              <ActionForm action={saveOrderNotes}>
                <input type="hidden" name="orderId" value={order.id} />
                <Label htmlFor="notes">Only staff see these. Saving does not change the status.</Label>
                <Textarea id="notes" name="notes" defaultValue={order.admin_notes ?? ""} maxLength={2000} rows={3} />
                <SubmitButton variant="outline" size="sm" className="mt-2">
                  Save notes
                </SubmitButton>
              </ActionForm>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Status</CardTitle>
            </CardHeader>
            <CardContent>
              {actions.length === 0 && (
                <p className="mb-1 text-sm text-muted-foreground">
                  This order is {order.status}. That is final: nothing more can be done to it.
                  {order.restocked_at && ` Stock was returned on ${formatDateTime(order.restocked_at)}.`}
                </p>
              )}
              <StatusActions orderId={order.id} code={order.code} actions={actions.map((action) => ({ action, label: TRANSITIONS[action].label }))} />
              {actions.includes("cancel") && <p className="mt-3 text-xs text-muted-foreground">Cancelling returns the stock for every item in this order.</p>}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Customer and delivery</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-3 text-sm">
                <div>
                  <dt className="text-muted-foreground">Name</dt>
                  <dd className="font-medium">{order.customer_name}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Mobile</dt>
                  <dd>
                    <a href={`tel:${order.mobile}`} className="tabular underline underline-offset-4">
                      {order.mobile}
                    </a>
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Address</dt>
                  <dd>
                    {order.address}
                    <br />
                    {order.city}, {order.province}
                  </dd>
                </div>
                {order.notes && (
                  <div>
                    <dt className="text-muted-foreground">Delivery notes</dt>
                    <dd className="whitespace-pre-wrap">{order.notes}</dd>
                  </div>
                )}
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Payment</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-3 text-sm">
                <div>
                  <dt className="text-muted-foreground">Method</dt>
                  <dd className="font-medium" data-payment>{PAYMENT_LABEL[order.payment_method]}</dd>
                </div>
                {order.payment_method === "gcash" && (
                  <div>
                    <dt className="text-muted-foreground">GCash reference</dt>
                    <dd className="tabular font-medium" data-gcash-ref>{order.gcash_ref}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-muted-foreground">{order.payment_method === "gcash" ? "Amount to match" : "Amount to collect"}</dt>
                  <dd className="tabular font-medium">{peso(order.total)}</dd>
                </div>
              </dl>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
