"use client";

import * as React from "react";
import type { CartItem, CartLineInfo } from "@/lib/types";

const STORAGE_KEY = "balay-cart-v1";
export const MAX_QTY = 20;

type CartState = {
  /** False until localStorage has been read in the browser. */
  ready: boolean;
  items: CartItem[];
  count: number;
  /** What the server last said about each variant in the cart. */
  info: Record<number, CartLineInfo>;
  freeShippingThreshold: number | null;
  refreshing: boolean;
  /** Changes the server made us apply to the cart, for the customer to read. */
  notices: string[];
  isOpen: boolean;
  open: () => void;
  close: () => void;
  add: (variantId: number, qty: number, stock: number) => { added: number };
  setQty: (variantId: number, qty: number) => void;
  remove: (variantId: number) => void;
  clear: () => void;
  /** Replace quantities after the server rejected an order for stock. */
  applyStock: (available: { variantId: number; available: number }[], gone?: number[]) => void;
  refresh: () => Promise<void>;
  dismissNotices: () => void;
};

const CartContext = React.createContext<CartState | null>(null);

export function useCart(): CartState {
  const value = React.useContext(CartContext);
  if (!value) throw new Error("useCart must be used inside <CartProvider>");
  return value;
}

function parse(raw: string | null): CartItem[] {
  if (!raw) return [];
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return [];
    const seen = new Map<number, number>();
    for (const entry of list) {
      const id = Number((entry as CartItem)?.variantId);
      const qty = Number((entry as CartItem)?.qty);
      if (Number.isInteger(id) && id > 0 && Number.isInteger(qty) && qty > 0) seen.set(id, Math.min(MAX_QTY, (seen.get(id) ?? 0) + qty));
    }
    return [...seen].map(([variantId, qty]) => ({ variantId, qty }));
  } catch {
    return [];
  }
}

export function CartProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = React.useState(false);
  const [items, setItems] = React.useState<CartItem[]>([]);
  const [info, setInfo] = React.useState<Record<number, CartLineInfo>>({});
  const [threshold, setThreshold] = React.useState<number | null>(null);
  const [refreshing, setRefreshing] = React.useState(false);
  const [notices, setNotices] = React.useState<string[]>([]);
  const [isOpen, setOpen] = React.useState(false);
  const itemsRef = React.useRef(items);
  itemsRef.current = items;

  // Read the saved cart only after the page has loaded in the browser, so the
  // server and the browser render the same thing first.
  React.useEffect(() => {
    let saved: CartItem[] = [];
    try {
      saved = parse(window.localStorage.getItem(STORAGE_KEY));
    } catch {
      // Storage can be blocked; the cart then lives for this visit only.
    }
    setItems(saved);
    setReady(true);
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) setItems(parse(event.newValue));
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);

  const write = React.useCallback((next: CartItem[]) => {
    itemsRef.current = next;
    setItems(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // See above.
    }
  }, []);

  const refresh = React.useCallback(async () => {
    const current = itemsRef.current;
    setRefreshing(true);
    try {
      const response = await fetch("/api/cart", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: current.map((item) => item.variantId) }),
      });
      if (!response.ok) return;
      const data = (await response.json()) as { lines: CartLineInfo[]; freeShippingThreshold: number };
      const byId: Record<number, CartLineInfo> = {};
      for (const line of data.lines) byId[line.variantId] = line;
      setInfo(byId);
      setThreshold(data.freeShippingThreshold);

      // Drop what is no longer sold, shrink what exceeds the stock, and say so.
      const changes: string[] = [];
      const next: CartItem[] = [];
      let dropped = 0;
      for (const item of itemsRef.current) {
        const line = byId[item.variantId];
        if (!line) {
          // Added while we were asking? Keep it; the next refresh will check it.
          if (!current.some((c) => c.variantId === item.variantId)) next.push(item);
          else dropped += 1;
          continue;
        }
        const label = line.variantName === "Standard" ? line.productName : `${line.productName} (${line.variantName})`;
        const max = Math.min(line.stock, MAX_QTY);
        if (max <= 0) changes.push(`${label} sold out and was removed from your cart.`);
        else if (item.qty > max) {
          changes.push(`Only ${max} left of ${label}. We changed the quantity from ${item.qty} to ${max}.`);
          next.push({ variantId: item.variantId, qty: max });
        } else next.push(item);
      }
      if (dropped > 0) changes.push(dropped === 1 ? "One item is no longer sold and was removed from your cart." : `${dropped} items are no longer sold and were removed from your cart.`);
      if (changes.length > 0) {
        write(next);
        setNotices((previous) => [...new Set([...previous, ...changes])]);
      }
    } catch {
      // Offline or the server is down: keep showing what we have.
    } finally {
      setRefreshing(false);
    }
  }, [write]);

  // Stable, so effects that depend on them do not re-run on every cart change.
  const open = React.useCallback(() => setOpen(true), []);
  const close = React.useCallback(() => setOpen(false), []);

  const value = React.useMemo<CartState>(
    () => ({
      ready,
      items,
      count: items.reduce((sum, item) => sum + item.qty, 0),
      info,
      freeShippingThreshold: threshold,
      refreshing,
      notices,
      isOpen,
      open,
      close,
      add(variantId, qty, stock) {
        const current = itemsRef.current;
        const existing = current.find((item) => item.variantId === variantId);
        const max = Math.min(stock, MAX_QTY);
        const target = Math.min(max, (existing?.qty ?? 0) + qty);
        const added = target - (existing?.qty ?? 0);
        if (added > 0) {
          write(existing ? current.map((item) => (item.variantId === variantId ? { ...item, qty: target } : item)) : [...current, { variantId, qty: target }]);
        }
        return { added };
      },
      setQty(variantId, qty) {
        const max = Math.min(info[variantId]?.stock ?? MAX_QTY, MAX_QTY);
        const next = Math.max(1, Math.min(max, Math.round(qty)));
        write(itemsRef.current.map((item) => (item.variantId === variantId ? { ...item, qty: next } : item)));
      },
      remove(variantId) {
        write(itemsRef.current.filter((item) => item.variantId !== variantId));
      },
      clear() {
        write([]);
        setNotices([]);
      },
      applyStock(available, gone = []) {
        const left = new Map(available.map((a) => [a.variantId, a.available]));
        write(
          itemsRef.current
            .filter((item) => !gone.includes(item.variantId))
            .map((item) => (left.has(item.variantId) ? { ...item, qty: Math.min(item.qty, left.get(item.variantId)!) } : item))
            .filter((item) => item.qty > 0),
        );
      },
      refresh,
      dismissNotices: () => setNotices([]),
    }),
    [ready, items, info, threshold, refreshing, notices, isOpen, open, close, write, refresh],
  );

  return <CartContext.Provider value={value}>{children}</CartContext.Provider>;
}
