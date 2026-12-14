import type { Metadata } from "next";
import Link from "next/link";
import { SafeImage } from "@/components/safe-image";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { requireSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { peso } from "@/lib/format";
import { listAdminProducts } from "@/lib/products-admin";
import { getSettings } from "@/lib/settings";

export const metadata: Metadata = { title: "Products" };

export default async function ProductsPage({ searchParams }: { searchParams: Promise<{ removed?: string }> }) {
  await requireSession();
  const db = await getDb();
  const [products, settings, params] = await Promise.all([listAdminProducts(db), getSettings(db), searchParams]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Products</h1>
        <Link href="/admin/products/new" className={buttonVariants()}>
          Add a product
        </Link>
      </div>
      {params.removed && (
        <p role="status" className="rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-900">
          Product deleted.
        </p>
      )}
      <Card>
        {products.length === 0 ? (
          <EmptyState title="No products yet">
            <p>Add your first product, or run <code>npm run seed</code> to load the demo catalogue.</p>
            <Link href="/admin/products/new" className={buttonVariants({ size: "sm", className: "mt-3" })}>
              Add a product
            </Link>
          </EmptyState>
        ) : (
          <Table>
            <thead>
              <tr>
                <Th sticky>Product</Th>
                <Th>Category</Th>
                <Th className="text-right">Price</Th>
                <Th className="text-right">Variants</Th>
                <Th className="text-right">Stock</Th>
                <Th>Flags</Th>
              </tr>
            </thead>
            <tbody>
              {products.map((p) => (
                <tr key={p.id} className={p.active ? "hover:bg-muted/40" : "text-muted-foreground"}>
                  <Td sticky>
                    <Link href={`/admin/products/${p.id}`} className="flex items-center gap-3">
                      <span className="relative block h-10 w-8 shrink-0 overflow-hidden rounded bg-muted">
                        <SafeImage src={p.image} alt="" sizes="32px" />
                      </span>
                      <span className="underline underline-offset-4">{p.name}</span>
                    </Link>
                  </Td>
                  <Td className="whitespace-nowrap">{p.category}</Td>
                  <Td className="tabular whitespace-nowrap text-right">
                    {peso(p.price)}
                    {p.compare_at !== null && <s className="ml-1 text-xs text-muted-foreground">{peso(p.compare_at)}</s>}
                  </Td>
                  <Td className="tabular text-right">{p.variant_count}</Td>
                  <Td className={`tabular text-right ${p.stock === 0 ? "font-semibold text-red-700" : ""}`}>{p.stock === 0 ? "Sold out" : p.stock}</Td>
                  <Td>
                    <span className="flex flex-wrap gap-1">
                      {!p.active && <Badge tone="grey">Not active</Badge>}
                      {p.featured && <Badge tone="blue">Featured</Badge>}
                      {settings.heroProductId === p.id && <Badge tone="green">Hero</Badge>}
                    </span>
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </div>
  );
}
