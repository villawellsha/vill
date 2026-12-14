"use client";

import * as React from "react";
import { useCart, MAX_QTY } from "@/components/cart/cart-provider";
import { MinusIcon, PlusIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { peso } from "@/lib/format";
import type { VariantInfo } from "@/lib/types";
import { cn } from "@/lib/utils";

type PurchaseState = {
  name: string;
  price: number;
  variants: VariantInfo[];
  selected: VariantInfo | null;
  select: (id: number) => void;
  qty: number;
  setQty: (qty: number) => void;
  max: number;
  soldOut: boolean;
  message: string;
  addToCart: () => void;
};

const PurchaseContext = React.createContext<PurchaseState | null>(null);
const usePurchase = () => {
  const value = React.useContext(PurchaseContext);
  if (!value) throw new Error("Purchase components must sit inside <PurchaseProvider>");
  return value;
};

/** Holds the chosen variant and quantity for a product page. */
export function PurchaseProvider({ name, price, variants, children }: { name: string; price: number; variants: VariantInfo[]; children: React.ReactNode }) {
  const cart = useCart();
  const firstInStock = variants.find((v) => v.stock > 0) ?? null;
  const [selectedId, setSelectedId] = React.useState<number | null>(firstInStock?.id ?? null);
  const [qty, setQtyState] = React.useState(1);
  const [message, setMessage] = React.useState("");
  const selected = variants.find((v) => v.id === selectedId && v.stock > 0) ?? null;
  const max = selected ? Math.min(selected.stock, MAX_QTY) : 0;

  const value: PurchaseState = {
    name,
    price,
    variants,
    selected,
    select(id) {
      const variant = variants.find((v) => v.id === id);
      if (!variant || variant.stock <= 0) return; // a sold-out variant cannot be selected
      setSelectedId(id);
      setQtyState((current) => Math.min(current, Math.min(variant.stock, MAX_QTY)));
      setMessage("");
    },
    qty,
    setQty: (next) => setQtyState(Math.max(1, Math.min(max || 1, Math.round(next) || 1))),
    max,
    soldOut: firstInStock === null,
    message,
    addToCart() {
      if (!selected) return;
      const { added } = cart.add(selected.id, qty, selected.stock);
      if (added === 0) setMessage(`You already have all ${max} we can sell you in your cart.`);
      else if (added < qty) setMessage(`Only ${added} more could be added: that is all we have left.`);
      else setMessage("");
      setQtyState(1);
      cart.open();
    },
  };
  return <PurchaseContext.Provider value={value}>{children}</PurchaseContext.Provider>;
}

export function QtyStepper({
  value,
  max,
  onChange,
  label,
  size = "md",
}: {
  value: number;
  max: number;
  onChange: (qty: number) => void;
  label: string;
  size?: "sm" | "md";
}) {
  const side = size === "sm" ? "h-11 w-11" : "h-12 w-12";
  return (
    <div role="group" aria-label={label} className="inline-flex items-center rounded-full border border-input bg-card">
      <button type="button" aria-label="Decrease quantity" disabled={value <= 1} onClick={() => onChange(value - 1)} className={cn(side, "flex items-center justify-center rounded-full transition-colors hover:bg-muted disabled:opacity-35")}>
        <MinusIcon width={18} height={18} />
      </button>
      <span aria-live="polite" className="tabular min-w-8 text-center text-base font-semibold" data-qty>
        {value}
      </span>
      <button type="button" aria-label="Increase quantity" disabled={value >= max} onClick={() => onChange(value + 1)} className={cn(side, "flex items-center justify-center rounded-full transition-colors hover:bg-muted disabled:opacity-35")}>
        <PlusIcon width={18} height={18} />
      </button>
    </div>
  );
}

/** Variant picker, quantity and (on wide screens) the add-to-cart button. */
export function PurchasePanel() {
  const p = usePurchase();
  const showPicker = !(p.variants.length === 1 && p.variants[0].name === "Standard");
  return (
    <div className="space-y-6">
      {showPicker && (
        <fieldset>
          <legend className="text-sm font-semibold">
            Choose one{p.selected && <span className="font-normal text-muted-foreground">: {p.selected.name}</span>}
          </legend>
          <div className="mt-3 flex flex-wrap gap-2">
            {p.variants.map((variant) => {
              const out = variant.stock <= 0;
              const checked = p.selected?.id === variant.id;
              return (
                <label
                  key={variant.id}
                  className={cn(
                    "relative inline-flex min-h-12 cursor-pointer items-center gap-2 rounded-full border px-5 text-sm font-medium transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                    checked ? "border-secondary bg-secondary text-secondary-foreground" : "border-input bg-card hover:border-foreground",
                    out && "cursor-not-allowed border-dashed border-border bg-transparent text-muted-foreground hover:border-border",
                  )}
                >
                  <input type="radio" name="variant" value={variant.id} checked={checked} disabled={out} onChange={() => p.select(variant.id)} className="sr-only" />
                  <span className={out ? "line-through" : undefined}>{variant.name}</span>
                  {out && <span className="text-xs no-underline">Sold out</span>}
                </label>
              );
            })}
          </div>
        </fieldset>
      )}

      {p.soldOut ? (
        <div className="rounded-lg border border-dashed border-input bg-card px-5 py-4">
          <p className="font-semibold">Sold out</p>
          <p className="mt-1 text-sm text-muted-foreground">This one is made in small batches. Message us and we will tell you when the next batch is ready.</p>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <QtyStepper label="Quantity" value={p.qty} max={p.max} onChange={p.setQty} />
          {p.selected && p.selected.stock <= 5 && (
            <p className="text-sm font-medium text-accent" data-low-stock>
              Only {p.selected.stock} left
            </p>
          )}
        </div>
      )}

      <div className="hidden lg:block">
        <Button size="lg" className="h-14 w-full" disabled={!p.selected} onClick={p.addToCart}>
          {p.soldOut ? "Sold out" : `Add to cart · ${peso(p.price * p.qty)}`}
        </Button>
      </div>
      <p aria-live="polite" className={cn("text-sm text-accent", !p.message && "hidden")}>
        {p.message}
      </p>
    </div>
  );
}

/** Phones: the add-to-cart button stays pinned to the bottom of the screen. */
export function StickyBuyBar() {
  const p = usePurchase();
  return (
    <div className="sticky bottom-0 z-20 border-t border-border bg-background/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md lg:hidden">
      <Button size="lg" className="h-14 w-full" disabled={!p.selected} onClick={p.addToCart} data-add-to-cart>
        {p.soldOut ? "Sold out" : `Add to cart · ${peso(p.price * p.qty)}`}
      </Button>
    </div>
  );
}
