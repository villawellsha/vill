import type { Metadata } from "next";
import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { listCategoryNames } from "@/lib/products-admin";
import { ProductForm } from "../product-form";

export const metadata: Metadata = { title: "New product" };

export default async function NewProductPage() {
  await requireSession();
  const categories = await listCategoryNames(await getDb());
  return (
    <div className="space-y-4">
      <Link href="/admin/products" className="text-sm underline underline-offset-4">
        ← All products
      </Link>
      <h1 className="text-xl font-semibold">New product</h1>
      <ProductForm product={null} categories={categories} />
    </div>
  );
}
