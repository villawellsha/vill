"use client";

import { BagIcon } from "@/components/icons";
import { useCart } from "./cart-provider";

export function CartButton() {
  const cart = useCart();
  // Until the saved cart has been read, show no number at all (same as the server).
  const count = cart.ready ? cart.count : 0;
  return (
    <button
      type="button"
      onClick={cart.open}
      aria-haspopup="dialog"
      aria-label={count > 0 ? `Open cart, ${count} item${count === 1 ? "" : "s"}` : "Open cart"}
      className="relative inline-flex h-11 w-11 items-center justify-center rounded-full transition-colors hover:bg-muted"
    >
      <BagIcon />
      {count > 0 && (
        <span data-cart-count className="tabular absolute right-0.5 top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[11px] font-semibold text-accent-foreground">
          {count}
        </span>
      )}
    </button>
  );
}
