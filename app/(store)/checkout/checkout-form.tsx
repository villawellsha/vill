"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { CartNotices } from "@/components/cart/cart-drawer";
import { useCart } from "@/components/cart/cart-provider";
import { SafeImage } from "@/components/safe-image";
import { StoreEmpty } from "@/components/store/empty";
import { Button, buttonVariants } from "@/components/ui/button";
import { peso } from "@/lib/format";
import { orderTotals, type ShippingRates } from "@/lib/shipping";
import { REGION_LABEL, type PaymentMethod, type Province, type RegionGroup } from "@/lib/types";
import { cn } from "@/lib/utils";
import { submitOrder } from "./actions";

type Props = {
  provinces: (Province & { group: RegionGroup })[];
  rates: ShippingRates;
  gcash: { number: string; name: string };
};

const control =
  "h-13 w-full rounded-lg border border-input bg-card px-4 text-base placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:bg-muted disabled:text-muted-foreground aria-[invalid=true]:border-destructive";

function Field({ id, label, error, hint, children }: { id: string; label: string; error?: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">
        {label}
      </label>
      {children}
      {hint && !error && (
        <p id={`${id}-hint`} className="mt-1.5 text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} role="alert" className="mt-1.5 text-sm font-medium text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

function newKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

export function CheckoutForm({ provinces, rates, gcash }: Props) {
  const cart = useCart();
  const { ready, refresh } = cart;
  const router = useRouter();

  const [province, setProvince] = React.useState("");
  const [city, setCity] = React.useState("");
  const [cities, setCities] = React.useState<string[] | null>(null);
  const [citiesError, setCitiesError] = React.useState(false);
  const [payment, setPayment] = React.useState<PaymentMethod>("cod");
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [message, setMessage] = React.useState("");
  const [pending, setPending] = React.useState(false);
  const [done, setDone] = React.useState<"placed" | "received" | null>(null);
  const messageRef = React.useRef<HTMLDivElement>(null);
  // One key per page load: a double tap or a retry can never create two orders.
  const idempotencyKey = React.useRef("");
  React.useEffect(() => {
    idempotencyKey.current = newKey();
  }, []);

  // Ask the server for current prices and stock as soon as the saved cart is known.
  React.useEffect(() => {
    if (ready) void refresh();
  }, [ready, refresh]);

  // Cities are loaded for the chosen province only.
  const loadCities = React.useCallback((slug: string) => {
    setCities(null);
    setCitiesError(false);
    if (!slug) return;
    fetch(`/api/cities/${slug}`)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error("failed"))))
      .then((list: string[]) => setCities(list))
      .catch(() => setCitiesError(true));
  }, []);

  const lines = cart.items.map((item) => ({ item, line: cart.info[item.variantId] })).filter((entry) => entry.line);
  const loaded = ready && lines.length === cart.items.length;
  const subtotal = lines.reduce((sum, entry) => sum + entry.line!.price * entry.item.qty, 0);
  const group = provinces.find((p) => p.slug === province)?.group ?? null;
  const totals = group ? orderTotals(subtotal, group, rates) : null;
  const amountToSend = totals ? peso(totals.total) : null;

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "");
    setPending(true);
    setMessage("");
    setErrors({});
    let result: Awaited<ReturnType<typeof submitOrder>>;
    try {
      result = await submitOrder({
        name: text("name"),
        mobile: text("mobile"),
        province,
        city,
        address: text("address"),
        notes: text("notes"),
        paymentMethod: payment,
        gcashRef: payment === "gcash" ? text("gcashRef") : "",
        items: cart.items,
        idempotencyKey: idempotencyKey.current,
        website: text("website"),
      });
    } catch {
      result = { ok: false, reason: "error", message: "We could not reach the shop. Check your connection and try again." };
    }
    if (result.ok) {
      if (result.code) {
        setDone("placed");
        cart.clear();
        router.replace(`/thank-you/${result.code}`);
      } else {
        setDone("received");
      }
      return;
    }
    setPending(false);
    setMessage(result.message);
    if (result.reason === "invalid") {
      setErrors(result.fieldErrors);
      const first = Object.keys(result.fieldErrors)[0];
      const field = first && document.getElementById(first === "paymentMethod" ? "pay-cod" : first);
      if (field) {
        field.focus();
        return;
      }
    }
    // The server said no for stock: correct the cart and keep the customer here.
    if (result.reason === "stock") cart.applyStock(result.shortages.map((s) => ({ variantId: s.variantId, available: s.available })));
    if (result.reason === "unavailable") cart.applyStock([], result.variantIds);
    if (result.reason === "stock" || result.reason === "unavailable") void refresh();
    messageRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
    messageRef.current?.focus();
  }

  if (done === "received") {
    return (
      <StoreEmpty title="Thank you" action={<Link href="/" className={buttonVariants({ size: "lg" })}>Back to the homepage</Link>}>
        <p>We have received your details.</p>
      </StoreEmpty>
    );
  }
  if (done === "placed") {
    return (
      <div className="py-24 text-center" role="status">
        <p className="font-display text-2xl">Order placed. One moment…</p>
      </div>
    );
  }
  if (ready && cart.items.length === 0) {
    return (
      <div>
        {(message || cart.notices.length > 0) && (
          <div className="mx-auto mt-6 max-w-md space-y-3">
            {message && <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm font-medium">{message}</p>}
            <CartNotices />
          </div>
        )}
        <StoreEmpty title="Your cart is empty" action={<Link href="/shop" className={buttonVariants({ size: "lg" })}>Browse the shop</Link>}>
          <p>Add something to your cart and come back here to check out.</p>
        </StoreEmpty>
      </div>
    );
  }

  const describe = (id: string, hint?: boolean) => (errors[id] ? `${id}-error` : hint ? `${id}-hint` : undefined);

  return (
    <form onSubmit={onSubmit} noValidate className="mt-8 lg:grid lg:grid-cols-[1.15fr_1fr] lg:items-start lg:gap-14" data-checkout>
      <div className="space-y-10">
        <div ref={messageRef} tabIndex={-1} className={cn("space-y-3 outline-none", !message && cart.notices.length === 0 && "hidden")}>
          {message && (
            <p role="alert" data-checkout-error className="rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm font-medium">
              {message}
            </p>
          )}
          <CartNotices />
        </div>

        <fieldset className="space-y-4">
          <legend className="mb-4 font-display text-2xl">1. Contact</legend>
          <Field id="name" label="Full name" error={errors.name}>
            <input id="name" name="name" autoComplete="name" required maxLength={100} aria-invalid={!!errors.name} aria-describedby={describe("name")} className={control} />
          </Field>
          <Field id="mobile" label="Mobile number" error={errors.mobile} hint="We will text this number to confirm your order.">
            <input
              id="mobile"
              name="mobile"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="0917 123 4567"
              required
              maxLength={20}
              aria-invalid={!!errors.mobile}
              aria-describedby={describe("mobile", true)}
              className={control}
            />
          </Field>
        </fieldset>

        <fieldset className="space-y-4">
          <legend className="mb-4 font-display text-2xl">2. Delivery address</legend>
          <Field id="province" label="Province" error={errors.province}>
            <select
              id="province"
              name="province"
              autoComplete="address-level1"
              required
              value={province}
              aria-invalid={!!errors.province}
              aria-describedby={describe("province")}
              onChange={(event) => {
                setProvince(event.target.value);
                setCity("");
                loadCities(event.target.value);
              }}
              className={control}
            >
              <option value="">Choose your province</option>
              {provinces.map((p) => (
                <option key={p.slug} value={p.slug}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
          <Field
            id="city"
            label="City or municipality"
            error={errors.city ?? (citiesError ? "We could not load the list. Choose your province again." : undefined)}
            hint={!province ? "Choose your province first." : undefined}
          >
            <select
              id="city"
              name="city"
              autoComplete="address-level2"
              required
              disabled={!cities}
              value={city}
              aria-invalid={!!errors.city}
              aria-describedby={describe("city", !province)}
              onChange={(event) => setCity(event.target.value)}
              className={control}
            >
              <option value="">{province && !cities && !citiesError ? "Loading…" : "Choose your city or municipality"}</option>
              {cities?.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          <Field id="address" label="House number, street and barangay" error={errors.address}>
            <input id="address" name="address" autoComplete="street-address" required maxLength={300} aria-invalid={!!errors.address} aria-describedby={describe("address")} className={control} />
          </Field>
          <Field id="notes" label="Delivery notes (optional)" error={errors.notes}>
            <textarea id="notes" name="notes" rows={2} maxLength={500} placeholder="Landmark, gate colour, best time to deliver" aria-invalid={!!errors.notes} className={cn(control, "h-auto py-3")} />
          </Field>
          {/* Honeypot: people never see or reach this field. */}
          <div className="hp-field" aria-hidden>
            <label htmlFor="website">Website</label>
            <input id="website" name="website" type="text" tabIndex={-1} autoComplete="off" />
          </div>
        </fieldset>

        <fieldset>
          <legend className="mb-4 font-display text-2xl">3. Payment</legend>
          <div className="space-y-3">
            {(
              [
                { value: "cod", title: "Cash on delivery", body: "Pay the rider in cash when your order arrives." },
                { value: "gcash", title: "GCash", body: "Send the total now and type in the reference number." },
              ] as const
            ).map((option) => (
              <label
                key={option.value}
                className={cn(
                  "flex min-h-16 cursor-pointer items-start gap-3 rounded-lg border bg-card px-4 py-3.5 transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ring",
                  payment === option.value ? "border-secondary ring-1 ring-secondary" : "border-input",
                )}
              >
                <input
                  id={`pay-${option.value}`}
                  type="radio"
                  name="paymentMethod"
                  value={option.value}
                  checked={payment === option.value}
                  onChange={() => setPayment(option.value)}
                  className="mt-1 h-5 w-5 accent-[var(--secondary)]"
                />
                <span>
                  <span className="block font-semibold">{option.title}</span>
                  <span className="block text-sm text-muted-foreground">{option.body}</span>
                </span>
              </label>
            ))}
          </div>
          {errors.paymentMethod && (
            <p role="alert" className="mt-2 text-sm font-medium text-destructive">
              {errors.paymentMethod}
            </p>
          )}

          {payment === "gcash" && (
            <div className="rise mt-4 rounded-lg bg-muted p-5" data-gcash-panel>
              <p className="eyebrow text-accent">Send your payment</p>
              <dl className="mt-3 space-y-2">
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-sm text-muted-foreground">GCash number</dt>
                  <dd className="tabular text-lg font-semibold">{gcash.number}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-4">
                  <dt className="text-sm text-muted-foreground">Account name</dt>
                  <dd className="text-right font-semibold">{gcash.name}</dd>
                </div>
                <div className="flex items-baseline justify-between gap-4 border-t border-border pt-2">
                  <dt className="text-sm text-muted-foreground">Exact amount to send</dt>
                  <dd className="tabular text-xl font-semibold" data-gcash-amount>
                    {amountToSend ?? "Choose your province first"}
                  </dd>
                </div>
              </dl>
              <div className="mt-4">
                <Field id="gcashRef" label="GCash reference number" error={errors.gcashRef} hint="The reference number on your GCash receipt, 8 to 20 letters or digits.">
                  <input
                    id="gcashRef"
                    name="gcashRef"
                    inputMode="text"
                    autoComplete="off"
                    autoCapitalize="characters"
                    spellCheck={false}
                    maxLength={20}
                    required
                    aria-invalid={!!errors.gcashRef}
                    aria-describedby={describe("gcashRef", true)}
                    className={control}
                  />
                </Field>
              </div>
            </div>
          )}
        </fieldset>
      </div>

      <section aria-labelledby="summary-title" className="mt-10 rounded-lg border border-border bg-card p-5 lg:sticky lg:top-24 lg:mt-0 lg:p-6">
        <h2 id="summary-title" className="font-display text-2xl">
          Your order
        </h2>
        {!loaded ? (
          <div className="mt-4 space-y-3" aria-hidden>
            <div className="h-16 animate-pulse rounded-md bg-muted" />
            <div className="h-16 animate-pulse rounded-md bg-muted" />
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {lines.map(({ item, line }) => (
              <li key={item.variantId} className="flex items-center gap-3 py-3" data-summary-line>
                <div className="relative h-16 w-14 shrink-0 overflow-hidden rounded-md bg-muted">
                  <SafeImage src={line!.image} alt="" sizes="56px" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="font-medium leading-tight">{line!.productName}</p>
                  <p className="text-sm text-muted-foreground">
                    {line!.variantName !== "Standard" && `${line!.variantName} · `}
                    {item.qty} × {peso(line!.price)}
                  </p>
                </div>
                <p className="tabular font-semibold">{peso(line!.price * item.qty)}</p>
              </li>
            ))}
          </ul>
        )}
        {errors.items && (
          <p role="alert" className="mt-2 text-sm font-medium text-destructive">
            {errors.items}
          </p>
        )}
        <dl className="mt-3 space-y-2 border-t border-border pt-4">
          <div className="flex justify-between">
            <dt>Subtotal</dt>
            <dd className="tabular" data-subtotal>
              {loaded ? peso(subtotal) : "…"}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt>
              Shipping{group && <span className="text-muted-foreground"> · {REGION_LABEL[group]}</span>}
            </dt>
            <dd className="tabular" data-shipping>
              {!totals || !loaded ? "Choose your province" : totals.shippingFee === 0 ? "Free" : peso(totals.shippingFee)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between border-t border-border pt-3 text-xl font-semibold">
            <dt>Total</dt>
            <dd className="tabular" data-total>
              {loaded ? peso(totals ? totals.total : subtotal) : "…"}
            </dd>
          </div>
        </dl>
        {loaded && totals && totals.shippingFee > 0 && (
          <p className="mt-2 text-sm text-muted-foreground">Add {peso(rates.freeShippingThreshold - subtotal)} more for free shipping.</p>
        )}
        <div className="mt-5 hidden lg:block">
          <Button type="submit" size="lg" className="h-14 w-full" disabled={pending || !loaded}>
            {pending ? "Placing your order…" : `Place order${totals && loaded ? ` · ${peso(totals.total)}` : ""}`}
          </Button>
        </div>
        <p className="mt-3 text-sm text-muted-foreground">We will text you within 24 hours to confirm your order before it ships.</p>
      </section>

      {/* Phones: the place-order button stays pinned to the bottom of the screen. */}
      <div className="sticky bottom-0 z-20 -mx-5 mt-8 border-t border-border bg-background/95 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 backdrop-blur-md sm:-mx-6 lg:hidden">
        <Button type="submit" size="lg" className="h-14 w-full" disabled={pending || !loaded} data-place-order>
          {pending ? "Placing your order…" : `Place order${totals && loaded ? ` · ${peso(totals.total)}` : ""}`}
        </Button>
      </div>
    </form>
  );
}
