import type { Metadata } from "next";
import { getDb } from "@/lib/db";
import { listProvinces } from "@/lib/ph";
import { getSettings } from "@/lib/settings";
import { regionGroupFor } from "@/lib/shipping";
import { CheckoutForm } from "./checkout-form";

export const metadata: Metadata = { title: "Checkout", robots: { index: false, follow: false } };

export default async function CheckoutPage() {
  const settings = await getSettings(await getDb());
  // Only the short province list travels with the page; cities are fetched per province.
  const provinces = listProvinces().map((p) => ({ ...p, group: regionGroupFor(p.slug)! }));
  return (
    <div className="mx-auto max-w-6xl px-5 pt-8 sm:px-6 lg:pt-12">
      <h1 className="font-display text-4xl tracking-tight sm:text-5xl">Checkout</h1>
      <CheckoutForm
        provinces={provinces}
        rates={{ freeShippingThreshold: settings.freeShippingThreshold, shippingFee: settings.shippingFee }}
        gcash={{ number: settings.gcashNumber, name: settings.gcashName }}
      />
    </div>
  );
}
