import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { requireSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getAdminProduct, listCategoryNames } from "@/lib/products-admin";
import { suite } from "@/lib/suite-app";
import { LINKS_MAX_AGE_MS, refreshLinks } from "@/lib/suite-links";
import { asOfLabel } from "@/lib/suite/cache";
import { removeProductAction } from "../actions";
import { ProductForm } from "../product-form";

export const metadata: Metadata = { title: "Edit product" };

export default async function EditProductPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string }> }) {
  await requireSession();
  const { id } = await params;
  if (!/^\d{1,9}$/.test(id)) notFound();
  const db = await getDb();
  // Ask inventory which SKUs it sells here (remembered for a minute; never fails this page).
  const links = await refreshLinks(db, suite.runtime(), { maxAgeMs: LINKS_MAX_AGE_MS });
  const product = await getAdminProduct(db, Number(id));
  if (!product) notFound();
  const categories = await listCategoryNames(db);
  const { created } = await searchParams;

  return (
    <div className="space-y-4">
      <Link href="/admin/products" className="text-sm underline underline-offset-4">
        ← All products
      </Link>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">{product.name}</h1>
        {product.active && (
          <Link href={`/product/${product.slug}`} className="text-sm underline underline-offset-4">
            View in store
          </Link>
        )}
      </div>
      <ProductForm product={product} categories={categories} justCreated={!!created} inventoryNote={links.stale ? `inventory did not answer; as of ${asOfLabel(links.asOf)}` : null} />
      <Card>
        <CardHeader>
          <CardTitle>Delete</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-sm text-muted-foreground">
            {product.ordered
              ? "This product appears in past orders, so it can never be removed completely. Deleting hides it from the store (sets it to not active); past orders keep their details."
              : "This product has never been ordered, so deleting removes it and its variants for good."}
          </p>
          <ActionForm action={removeProductAction} confirm={product.ordered ? `Hide ${product.name} from the store?` : `Delete ${product.name} for good?`}>
            <input type="hidden" name="id" value={product.id} />
            <SubmitButton variant="destructive" size="sm" pendingText="Working…" disabled={product.ordered && !product.active}>
              {product.ordered ? (product.active ? "Delete (hide from store)" : "Already hidden") : "Delete product"}
            </SubmitButton>
          </ActionForm>
        </CardContent>
      </Card>
    </div>
  );
}
