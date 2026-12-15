import { CartDrawerLazy } from "@/components/cart/cart-drawer-lazy";
import { CartProvider } from "@/components/cart/cart-provider";
import { Footer } from "@/components/store/footer";
import { Header } from "@/components/store/header";
import { getDb } from "@/lib/db";
import { getSettings } from "@/lib/settings";

// The storefront is rendered on the server for every request: stock and prices are always current.
export const dynamic = "force-dynamic";

export default async function StoreLayout({ children }: { children: React.ReactNode }) {
  const settings = await getSettings(await getDb());
  return (
    <CartProvider>
      {settings.demoCatalogue && (
        // The seed catalogue is invented: say so wherever it is shown under the villa's name.
        <p role="note" data-demo-notice className="bg-amber-100 px-4 py-2 text-center text-xs font-medium text-amber-950">
          Demo data: the products, prices and photos on this site are made-up samples, not real items for sale.
        </p>
      )}
      <Header freeShippingThreshold={settings.freeShippingThreshold} />
      <main id="main">{children}</main>
      <Footer />
      <CartDrawerLazy />
    </CartProvider>
  );
}
