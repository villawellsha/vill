"use client";

import * as React from "react";
import { SafeImage } from "@/components/safe-image";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Label, Textarea } from "@/components/ui/input";
import type { AdminProduct } from "@/lib/products-admin";
import { cn, type ActionResult } from "@/lib/utils";
import { saveProductAction } from "./actions";

type VariantDraft = {
  key: string; id: number | null; name: string; sku: string; stock: string; stockWas: number | null; active: boolean;
  /** Kept in inventory (SPEC-07 6.3): the stock is shown, not edited, and the server ignores any change to it. */
  linked: boolean; stockUrl: string | null; skuWas: string;
};
type ImageDraft = { key: string; url: string };
type Draft = {
  name: string; slug: string; category: string; description: string; details: string; howToUse: string;
  price: string; compareAt: string; featured: boolean; active: boolean; hero: boolean;
  images: ImageDraft[]; variants: VariantDraft[];
};

let keySeed = 0;
const nextKey = () => `k${(keySeed += 1)}`;

// The same rule as slugify() on the server.
const toSlug = (text: string) =>
  text.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 80);

function toDraft(product: AdminProduct | null, keep?: Draft): Draft {
  if (!product) {
    return {
      name: "", slug: "", category: "", description: "", details: "", howToUse: "", price: "", compareAt: "",
      featured: false, active: true, hero: false, images: [],
      variants: [{ key: nextKey(), id: null, name: "Standard", sku: "", stock: "0", stockWas: null, active: true, linked: false, stockUrl: null, skuWas: "" }],
    };
  }
  return {
    name: product.name, slug: product.slug, category: product.category, description: product.description, details: product.details, howToUse: product.howToUse,
    price: String(product.price), compareAt: product.compareAt === null ? "" : String(product.compareAt),
    featured: product.featured, active: product.active, hero: product.hero,
    // Rows keep their keys across a save, so nothing on screen jumps or loses focus.
    images: product.images.map((url, i) => ({ key: keep?.images[i]?.key ?? nextKey(), url })),
    variants: product.variants.map((v) => ({
      key: keep?.variants.find((d) => d.id === v.id || (d.id === null && d.name.trim() === v.name))?.key ?? nextKey(),
      id: v.id, name: v.name, sku: v.sku, stock: String(v.stock), stockWas: v.stock, active: v.active,
      linked: v.linked, stockUrl: v.stockUrl, skuWas: v.sku,
    })),
  };
}

const wholeNumber = (text: string): number => (/^\d+$/.test(text.trim().replace(/[₱,]/g, "")) ? Number(text.trim().replace(/[₱,]/g, "")) : Number.NaN);

export function ProductForm({
  product,
  categories,
  justCreated = false,
  inventoryNote = null,
}: {
  product: AdminProduct | null;
  categories: string[];
  justCreated?: boolean;
  /** Set when inventory could not be asked just now: "as of 10:42 AM". */
  inventoryNote?: string | null;
}) {
  const [draft, setDraft] = React.useState<Draft>(() => toDraft(product));
  const [slugTouched, setSlugTouched] = React.useState(product !== null);
  const [result, setResult] = React.useState<ActionResult>(justCreated ? { ok: true, message: "Product created." } : { ok: true, message: "" });
  const [pending, setPending] = React.useState(false);
  const [newImage, setNewImage] = React.useState("");
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const setVariant = (key: string, change: Partial<VariantDraft>) => setDraft((d) => ({ ...d, variants: d.variants.map((v) => (v.key === key ? { ...v, ...change } : v)) }));

  function addImage() {
    const url = newImage.trim();
    if (!url) return;
    setDraft((d) => ({ ...d, images: [...d.images, { key: nextKey(), url }] }));
    setNewImage("");
  }
  function moveImage(index: number, by: number) {
    setDraft((d) => {
      const images = [...d.images];
      const target = index + by;
      if (target < 0 || target >= images.length) return d;
      [images[index], images[target]] = [images[target], images[index]];
      return { ...d, images };
    });
  }

  async function onSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setResult({ ok: true, message: "" });
    const pendingImage = newImage.trim();
    const images = [...draft.images.map((i) => i.url.trim()).filter(Boolean), ...(pendingImage ? [pendingImage] : [])];
    try {
      const saved = await saveProductAction({
        id: product?.id ?? null,
        name: draft.name, slug: draft.slug, category: draft.category, description: draft.description, details: draft.details, howToUse: draft.howToUse,
        price: wholeNumber(draft.price),
        compareAt: draft.compareAt.trim() === "" ? null : wholeNumber(draft.compareAt),
        images, featured: draft.featured, active: draft.active, hero: draft.hero,
        variants: draft.variants.map((v) => ({ id: v.id, name: v.name, sku: v.sku, stock: wholeNumber(v.stock), stockWas: v.stockWas, active: v.active })),
      });
      // A new product redirects to its own page; an update comes back here.
      if (saved) {
        setResult({ ok: saved.ok, message: saved.message });
        if (saved.ok && saved.product) {
          setDraft((current) => toDraft(saved.product!, current));
          setNewImage("");
        }
      }
    } catch (error) {
      if (error && typeof error === "object" && "digest" in error) throw error;
      setResult({ ok: false, message: "We could not reach the server. Nothing was saved; please try again." });
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4" noValidate>
      <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Product</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label="Name" htmlFor="name" className="sm:col-span-2">
              <Input
                id="name"
                value={draft.name}
                maxLength={120}
                required
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value, slug: slugTouched ? d.slug : toSlug(e.target.value) }))}
              />
            </Field>
            <Field label="Slug" htmlFor="slug" hint={`Web address: /product/${draft.slug || "…"}`}>
              <Input
                id="slug"
                value={draft.slug}
                maxLength={80}
                required
                spellCheck={false}
                autoCapitalize="none"
                onChange={(e) => {
                  setSlugTouched(true);
                  set("slug", e.target.value);
                }}
              />
            </Field>
            <Field label="Category" htmlFor="category" hint="Pick one or type a new one.">
              <Input id="category" list="category-list" value={draft.category} maxLength={60} required onChange={(e) => set("category", e.target.value)} />
              <datalist id="category-list">
                {categories.map((c) => (
                  <option key={c} value={c} />
                ))}
              </datalist>
            </Field>
            <Field label="Price (₱)" htmlFor="price">
              <Input id="price" inputMode="numeric" value={draft.price} required onChange={(e) => set("price", e.target.value)} />
            </Field>
            <Field label="Compare-at price (₱)" htmlFor="compareAt" hint="Optional. Shown struck through beside the price.">
              <Input id="compareAt" inputMode="numeric" value={draft.compareAt} onChange={(e) => set("compareAt", e.target.value)} />
            </Field>
            <Field label="Description" htmlFor="description" className="sm:col-span-2">
              <Textarea id="description" rows={3} value={draft.description} maxLength={2000} onChange={(e) => set("description", e.target.value)} />
            </Field>
            <Field label="Details tab" htmlFor="details" hint="One paragraph per line." className="sm:col-span-2">
              <Textarea id="details" rows={3} value={draft.details} maxLength={4000} onChange={(e) => set("details", e.target.value)} />
            </Field>
            <Field label="How to use tab" htmlFor="howToUse" hint="One paragraph per line." className="sm:col-span-2">
              <Textarea id="howToUse" rows={3} value={draft.howToUse} maxLength={4000} onChange={(e) => set("howToUse", e.target.value)} />
            </Field>
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Visibility</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {(
                [
                  ["active", "Active", "Shown in the store and can be ordered."],
                  ["featured", "Featured", "Appears in the best-sellers row on the homepage."],
                  ["hero", "Homepage hero", "The one product the top of the homepage is built around."],
                ] as const
              ).map(([key, label, hint]) => (
                <label key={key} className="flex min-h-10 cursor-pointer items-start gap-3">
                  <input type="checkbox" checked={draft[key]} onChange={(e) => set(key, e.target.checked)} className="mt-1 h-4 w-4 accent-[var(--secondary)]" data-flag={key} />
                  <span>
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="block text-xs text-muted-foreground">{hint}</span>
                  </span>
                </label>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Images</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {draft.images.length === 0 && <p className="text-sm text-muted-foreground">No images yet. The store shows a neutral placeholder until you add one.</p>}
              <ul className="space-y-2">
                {draft.images.map((image, index) => (
                  <li key={image.key} className="flex items-center gap-2" data-image-row>
                    <div className="relative h-12 w-10 shrink-0 overflow-hidden rounded bg-muted">
                      <SafeImage src={image.url} alt="" sizes="40px" />
                    </div>
                    <Input
                      aria-label={`Image ${index + 1} URL`}
                      value={image.url}
                      spellCheck={false}
                      onChange={(e) => setDraft((d) => ({ ...d, images: d.images.map((i) => (i.key === image.key ? { ...i, url: e.target.value } : i)) }))}
                      className="min-w-0 flex-1"
                    />
                    <Button type="button" variant="outline" size="xs" aria-label={`Move image ${index + 1} up`} disabled={index === 0} onClick={() => moveImage(index, -1)}>
                      ↑
                    </Button>
                    <Button type="button" variant="outline" size="xs" aria-label={`Move image ${index + 1} down`} disabled={index === draft.images.length - 1} onClick={() => moveImage(index, 1)}>
                      ↓
                    </Button>
                    <Button type="button" variant="outline" size="xs" aria-label={`Remove image ${index + 1}`} onClick={() => setDraft((d) => ({ ...d, images: d.images.filter((i) => i.key !== image.key) }))}>
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
              <div>
                <Label htmlFor="new-image">Add an image URL</Label>
                <div className="flex gap-2">
                  <Input
                    id="new-image"
                    value={newImage}
                    placeholder="https://images.unsplash.com/…"
                    spellCheck={false}
                    onChange={(e) => setNewImage(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") {
                        e.preventDefault();
                        addImage();
                      }
                    }}
                    className="min-w-0 flex-1"
                  />
                  <Button type="button" variant="outline" onClick={addImage}>
                    Add
                  </Button>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">The first image is the main one. Unsplash images are resized automatically; other addresses are shown as they are.</p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Variants</CardTitle>
          <Button type="button" variant="outline" size="sm" onClick={() => setDraft((d) => ({ ...d, variants: [...d.variants, { key: nextKey(), id: null, name: "", sku: "", stock: "0", stockWas: null, active: true, linked: false, stockUrl: null, skuWas: "" }] }))}>
            Add variant
          </Button>
        </CardHeader>
        <CardContent>
          <p className="mb-3 text-xs text-muted-foreground">Variants share the product&apos;s price and differ only in stock and SKU. A product with no options keeps one variant called Standard.</p>
          <ul className="space-y-3">
            {draft.variants.map((variant, index) => (
              <li key={variant.key} className="grid grid-cols-2 items-end gap-2 border-b border-border pb-3 last:border-0 last:pb-0 sm:grid-cols-[1.4fr_1fr_6rem_auto_auto]" data-variant-row>
                <Field label="Name" htmlFor={`v-name-${variant.key}`} className="col-span-2 sm:col-span-1">
                  <Input id={`v-name-${variant.key}`} value={variant.name} maxLength={60} onChange={(e) => setVariant(variant.key, { name: e.target.value })} />
                </Field>
                <Field label="SKU" htmlFor={`v-sku-${variant.key}`}>
                  <Input id={`v-sku-${variant.key}`} value={variant.sku} maxLength={40} spellCheck={false} onChange={(e) => setVariant(variant.key, { sku: e.target.value })} />
                </Field>
                {variant.linked ? (
                  // Linked to inventory: the number is kept there and only shown here.
                  <div data-linked-stock>
                    <Label htmlFor={`v-stock-${variant.key}`}>Stock</Label>
                    <Input id={`v-stock-${variant.key}`} value={variant.stock} readOnly aria-readonly="true" aria-describedby={`v-stock-note-${variant.key}`} tabIndex={-1} className="cursor-not-allowed bg-muted text-muted-foreground" />
                  </div>
                ) : (
                  <Field label="Stock" htmlFor={`v-stock-${variant.key}`}>
                    <Input id={`v-stock-${variant.key}`} inputMode="numeric" value={variant.stock} onChange={(e) => setVariant(variant.key, { stock: e.target.value })} />
                  </Field>
                )}
                <label className="flex h-10 cursor-pointer items-center gap-2 text-sm">
                  <input type="checkbox" checked={variant.active} onChange={(e) => setVariant(variant.key, { active: e.target.checked })} className="h-4 w-4 accent-[var(--secondary)]" />
                  Active
                </label>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-10 justify-self-end"
                  disabled={draft.variants.length === 1}
                  aria-label={`Remove variant ${variant.name || index + 1}`}
                  onClick={() => setDraft((d) => ({ ...d, variants: d.variants.filter((v) => v.key !== variant.key) }))}
                >
                  Remove
                </Button>
                {variant.linked && (
                  <p id={`v-stock-note-${variant.key}`} className="col-span-full text-xs text-muted-foreground" data-linked-note>
                    From inventory{inventoryNote ? <span className="text-amber-800"> ({inventoryNote})</span> : null}. Stock for this variant is kept in the inventory system and changes here when it changes there.{" "}
                    {variant.stockUrl ? (
                      <a href={variant.stockUrl} className="underline underline-offset-4" data-stock-link>
                        Open this item in inventory
                      </a>
                    ) : (
                      "Change it in the inventory system."
                    )}
                    {variant.sku.trim() !== variant.skuWas && <span className="mt-1 block text-amber-800">Changing the SKU removes the link to inventory when you save.</span>}
                  </p>
                )}
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>

      <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t border-border bg-card px-4 py-3">
        <Button type="submit" disabled={pending} className="h-11 px-6" data-save>
          {pending ? "Saving…" : product ? "Save product" : "Create product"}
        </Button>
        <div aria-live="polite" className="min-w-0 flex-1">
          {result.message && (
            <p role={result.ok ? "status" : "alert"} data-save-message className={cn("rounded-md border px-3 py-2 text-sm", result.ok ? "border-green-300 bg-green-50 text-green-900" : "border-red-300 bg-red-50 text-red-900")}>
              <span className="font-semibold">{result.ok ? "Saved. " : "Not saved. "}</span>
              {result.message}
            </p>
          )}
        </div>
      </div>
    </form>
  );
}
