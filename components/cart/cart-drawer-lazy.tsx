"use client";

import dynamic from "next/dynamic";
import * as React from "react";
import { useCart } from "./cart-provider";

const load = () => import("./cart-drawer").then((m) => m.CartDrawer);
const CartDrawer = dynamic(load, { ssr: false });

/**
 * Keeps the cart drawer's code out of the first page load. It is fetched the
 * first time the customer touches the page (or straight away if their saved
 * cart has something in it) and mounted the first time the cart opens.
 */
export function CartDrawerLazy() {
  const { isOpen, ready, count } = useCart();
  const [wanted, setWanted] = React.useState(false);

  React.useEffect(() => {
    if (isOpen) setWanted(true);
  }, [isOpen]);

  React.useEffect(() => {
    if (ready && count > 0) void load();
  }, [ready, count]);

  React.useEffect(() => {
    const warm = () => void load();
    const options = { once: true, passive: true } as const;
    window.addEventListener("pointerdown", warm, options);
    window.addEventListener("keydown", warm, options);
    return () => {
      window.removeEventListener("pointerdown", warm);
      window.removeEventListener("keydown", warm);
    };
  }, []);

  return wanted ? <CartDrawer /> : null;
}
