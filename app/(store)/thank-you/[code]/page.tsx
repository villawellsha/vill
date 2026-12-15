import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CheckIcon } from "@/components/icons";
import { buttonVariants } from "@/components/ui/button";
import { brand } from "@/lib/brand";
import { getDb } from "@/lib/db";
import { peso } from "@/lib/format";
import { getOrderByCode } from "@/lib/orders";
import { PAYMENT_LABEL } from "@/lib/types";

// Order codes are easy to guess, so this page never shows who ordered or where it is going.
export const metadata: Metadata = { title: "Thank you", robots: { index: false, follow: false, nocache: true } };

export default async function ThankYouPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  if (!/^[A-Z0-9]{1,8}-\d{4}-\d{4,}$/.test(code)) notFound();
  const order = await getOrderByCode(await getDb(), code);
  if (!order) notFound();
  const cancelled = order.status === "cancelled";

  return (
    <div className="mx-auto max-w-xl px-5 pt-12 sm:px-6 lg:pt-16">
      <span className="flex h-14 w-14 items-center justify-center rounded-full bg-secondary text-secondary-foreground">
        <CheckIcon width={26} height={26} strokeWidth={2.2} />
      </span>
      <p className="eyebrow mt-6 text-accent">{cancelled ? "This order was cancelled" : "Order received"}</p>
      <h1 className="mt-2 font-display text-4xl tracking-tight sm:text-5xl">Salamat! We have your order.</h1>
      <p className="mt-4 text-lg">
        Your order code is{" "}
        <strong className="tabular whitespace-nowrap rounded-md bg-muted px-2 py-1 font-semibold" data-order-code>
          {order.code}
        </strong>
        . Keep it for reference.
      </p>

      <section aria-labelledby="next" className="mt-8 rounded-lg bg-muted p-5">
        <h2 id="next" className="font-display text-xl">
          What happens next
        </h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 leading-relaxed">
          <li>We&apos;ll text you to confirm within 24 hours.</li>
          {order.payment_method === "gcash" ? (
            <li>We match your GCash payment of {peso(order.total)} to the reference you gave us.</li>
          ) : (
            <li>Please have {peso(order.total)} in cash ready for the rider.</li>
          )}
          <li>We pack your order and hand it to the courier, then text you again when it ships.</li>
        </ol>
      </section>

      <section aria-labelledby="items" className="mt-8">
        <h2 id="items" className="font-display text-xl">
          Your items
        </h2>
        <ul className="mt-2 divide-y divide-border border-y border-border">
          {order.items.map((item) => (
            <li key={item.id} className="flex items-baseline justify-between gap-4 py-3">
              <div>
                <p className="font-medium">{item.name_snapshot}</p>
                <p className="text-sm text-muted-foreground">
                  {item.variant_snapshot !== "Standard" && `${item.variant_snapshot} · `}
                  {item.qty} × {peso(item.price_snapshot)}
                </p>
              </div>
              <p className="tabular font-semibold">{peso(item.price_snapshot * item.qty)}</p>
            </li>
          ))}
        </ul>
        <dl className="mt-4 space-y-2">
          <div className="flex justify-between">
            <dt>Subtotal</dt>
            <dd className="tabular">{peso(order.subtotal)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>Shipping</dt>
            <dd className="tabular">{order.shipping_fee === 0 ? "Free" : peso(order.shipping_fee)}</dd>
          </div>
          <div className="flex items-baseline justify-between border-t border-border pt-3 text-xl font-semibold">
            <dt>Total</dt>
            <dd className="tabular" data-order-total>
              {peso(order.total)}
            </dd>
          </div>
          <div className="flex justify-between pt-1 text-muted-foreground">
            <dt>Payment</dt>
            <dd>{PAYMENT_LABEL[order.payment_method]}</dd>
          </div>
        </dl>
      </section>

      <p className="mt-8 text-sm text-muted-foreground">
        {brand.contact.email ? (
          <>
            Need to change something? Message us at{" "}
            <a href={`mailto:${brand.contact.email}`} className="underline underline-offset-4">
              {brand.contact.email}
            </a>{" "}
            with your order code.
          </>
        ) : (
          "Need to change something? Tell us when we text you to confirm, and keep your order code at hand."
        )}
      </p>
      <Link href="/shop" className={buttonVariants({ variant: "outline", size: "lg", className: "mt-6 w-full sm:w-auto" })}>
        Keep shopping
      </Link>
    </div>
  );
}
