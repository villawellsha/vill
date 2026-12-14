"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import * as React from "react";
import { CloseIcon } from "@/components/icons";
import { SafeImage } from "@/components/safe-image";
import { QtyStepper } from "@/components/store/purchase";
import { buttonVariants } from "@/components/ui/button";
import { peso } from "@/lib/format";
import { cn } from "@/lib/utils";
import { MAX_QTY, useCart } from "./cart-provider";

export function CartNotices() {
  const cart = useCart();
  if (cart.notices.length === 0) return null;
  return (
    <div role="status" data-cart-notice className="rounded-lg border border-accent/40 bg-accent/10 px-4 py-3 text-sm">
      <p className="font-semibold">We updated your cart</p>
      <ul className="mt-1 space-y-1">
        {cart.notices.map((notice) => (
          <li key={notice}>{notice}</li>
        ))}
      </ul>
      <button type="button" onClick={cart.dismissNotices} className="mt-2 inline-flex min-h-9 items-center font-semibold underline underline-offset-4 hover:no-underline">
        OK, got it
      </button>
    </div>
  );
}

/** "₱350 away from free shipping", then "You've unlocked free shipping". */
export function FreeShippingBar({ subtotal, threshold }: { subtotal: number; threshold: number }) {
  const away = Math.max(0, threshold - subtotal);
  const percent = threshold > 0 ? Math.min(100, Math.round((subtotal / threshold) * 100)) : 100;
  return (
    <div data-free-shipping>
      <p className="text-sm font-medium">{away > 0 ? `${peso(away)} away from free shipping` : "You've unlocked free shipping"}</p>
      <div
        role="progressbar"
        aria-label="Progress to free shipping"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div className={cn("h-full rounded-full transition-[width] duration-500 ease-out", away > 0 ? "bg-accent" : "bg-secondary")} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

export function CartDrawer() {
  const cart = useCart();
  const { close, refresh, ready } = cart;
  // Mounted closed, then opened on the next frame, so the first opening slides in like every other.
  const [entered, setEntered] = React.useState(false);
  React.useEffect(() => {
    const frame = requestAnimationFrame(() => setEntered(true));
    return () => cancelAnimationFrame(frame);
  }, []);
  const isOpen = cart.isOpen && entered;
  const panel = React.useRef<HTMLDivElement>(null);
  const opener = React.useRef<Element | null>(null);
  const pathname = usePathname();

  // Close when the customer moves to another page (not when the drawer first mounts).
  const lastPath = React.useRef(pathname);
  React.useEffect(() => {
    if (lastPath.current === pathname) return;
    lastPath.current = pathname;
    close();
  }, [pathname, close]);

  // Every time the drawer opens, ask the server for current prices and stock.
  React.useEffect(() => {
    if (isOpen && ready) void refresh();
  }, [isOpen, ready, refresh]);

  // Dialog behaviour: remember what had focus, trap Tab inside, close on Escape, stop the page scrolling.
  React.useEffect(() => {
    if (!isOpen) return;
    opener.current = document.activeElement;
    const node = panel.current;
    node?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        close();
        return;
      }
      if (event.key !== "Tab" || !node) return;
      const focusable = [...node.querySelectorAll<HTMLElement>('a[href], button:not([disabled]), input, select, textarea, [tabindex]:not([tabindex="-1"])')];
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, [isOpen, close]);

  const lines = cart.items.map((item) => ({ item, line: cart.info[item.variantId] }));
  const known = lines.filter((entry) => entry.line);
  const subtotal = known.reduce((sum, entry) => sum + entry.line!.price * entry.item.qty, 0);
  const loading = cart.items.length > 0 && known.length < lines.length;

  return (
    <div className={cn("fixed inset-0 z-50", isOpen ? "visible" : "invisible delay-300")} aria-hidden={!isOpen}>
      <div className={cn("absolute inset-0 bg-black/45 transition-opacity duration-300", isOpen ? "opacity-100" : "opacity-0")} onClick={close} />
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby="cart-title"
        inert={!isOpen}
        className={cn(
          "absolute inset-y-0 right-0 flex w-full max-w-md flex-col bg-background shadow-2xl transition-transform duration-300 ease-out",
          isOpen ? "translate-x-0" : "translate-x-full",
        )}
      >
        <div className="flex items-center justify-between border-b border-border px-5 py-3">
          <h2 id="cart-title" className="font-display text-2xl">
            Your cart{cart.count > 0 && <span className="tabular text-base text-muted-foreground"> ({cart.count})</span>}
          </h2>
          <button type="button" onClick={close} data-autofocus aria-label="Close cart" className="-mr-2 inline-flex h-11 w-11 items-center justify-center rounded-full hover:bg-muted">
            <CloseIcon />
          </button>
        </div>

        {cart.items.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center px-8 text-center">
            <CartNotices />
            <p className="mt-4 font-display text-2xl">Your cart is empty</p>
            <p className="mt-2 text-muted-foreground">Start with a best seller, or browse everything we make.</p>
            <Link href="/shop" onClick={close} className={buttonVariants({ size: "lg", className: "mt-6" })}>
              Browse the shop
            </Link>
          </div>
        ) : (
          <>
            <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
              <CartNotices />
              {cart.freeShippingThreshold !== null && !loading && <FreeShippingBar subtotal={subtotal} threshold={cart.freeShippingThreshold} />}
              <ul className="divide-y divide-border">
                {lines.map(({ item, line }) =>
                  line ? (
                    <li key={item.variantId} className="flex gap-4 py-4" data-cart-line>
                      <Link href={`/product/${line.slug}`} onClick={close} className="relative h-24 w-20 shrink-0 overflow-hidden rounded-md bg-muted" tabIndex={-1} aria-hidden>
                        <SafeImage src={line.image} alt="" sizes="80px" />
                      </Link>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <Link href={`/product/${line.slug}`} onClick={close} className="font-display text-lg leading-tight underline-offset-4 hover:underline">
                              {line.productName}
                            </Link>
                            {line.variantName !== "Standard" && <p className="text-sm text-muted-foreground">{line.variantName}</p>}
                          </div>
                          <p className="tabular shrink-0 font-semibold">{peso(line.price * item.qty)}</p>
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <QtyStepper
                            size="sm"
                            label={`Quantity of ${line.productName}`}
                            value={item.qty}
                            max={Math.min(line.stock, MAX_QTY)}
                            onChange={(qty) => cart.setQty(item.variantId, qty)}
                          />
                          <button
                            type="button"
                            onClick={() => cart.remove(item.variantId)}
                            aria-label={`Remove ${line.productName} from cart`}
                            className="inline-flex min-h-11 items-center px-2 text-sm text-muted-foreground underline underline-offset-4 hover:text-foreground"
                          >
                            Remove
                          </button>
                        </div>
                        {item.qty >= Math.min(line.stock, MAX_QTY) && line.stock < MAX_QTY && <p className="mt-1 text-xs text-accent">That is all we have left.</p>}
                      </div>
                    </li>
                  ) : (
                    <li key={item.variantId} className="flex gap-4 py-4" aria-hidden>
                      <div className="h-24 w-20 shrink-0 animate-pulse rounded-md bg-muted" />
                      <div className="flex-1 space-y-2 pt-1">
                        <div className="h-4 w-2/3 animate-pulse rounded bg-muted" />
                        <div className="h-4 w-1/3 animate-pulse rounded bg-muted" />
                      </div>
                    </li>
                  ),
                )}
              </ul>
            </div>
            <div className="border-t border-border px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-4">
              <dl className="space-y-1">
                <div className="flex items-baseline justify-between text-lg">
                  <dt className="font-semibold">Subtotal</dt>
                  <dd className="tabular font-semibold" data-cart-subtotal>
                    {loading ? "…" : peso(subtotal)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between text-sm text-muted-foreground">
                  <dt>Shipping</dt>
                  <dd>Calculated at checkout</dd>
                </div>
              </dl>
              <Link href="/checkout" onClick={close} className={buttonVariants({ size: "lg", className: "mt-4 h-14 w-full" })} data-checkout-link>
                Checkout
              </Link>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
