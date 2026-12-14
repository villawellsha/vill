import type { Metadata } from "next";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { requireSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { saveSettingsAction } from "./actions";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  await requireSession();
  const s = await getSettings(await getDb());
  return (
    <div className="max-w-2xl space-y-4">
      <h1 className="text-xl font-semibold">Settings</h1>
      <ActionForm action={saveSettingsAction} className="space-y-4">
        <Card>
          <CardHeader>
            <CardTitle>Shipping</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-3">
            <Field label="Free-shipping threshold (₱)" htmlFor="free_shipping_threshold" hint="Orders with a subtotal at or above this ship free." className="sm:col-span-3">
              <Input id="free_shipping_threshold" name="free_shipping_threshold" inputMode="numeric" defaultValue={s.freeShippingThreshold} required className="sm:max-w-48" />
            </Field>
            <Field label="Metro Manila fee (₱)" htmlFor="shipping_fee_ncr">
              <Input id="shipping_fee_ncr" name="shipping_fee_ncr" inputMode="numeric" defaultValue={s.shippingFee.ncr} required />
            </Field>
            <Field label="Luzon fee (₱)" htmlFor="shipping_fee_luzon">
              <Input id="shipping_fee_luzon" name="shipping_fee_luzon" inputMode="numeric" defaultValue={s.shippingFee.luzon} required />
            </Field>
            <Field label="Visayas and Mindanao fee (₱)" htmlFor="shipping_fee_vismin">
              <Input id="shipping_fee_vismin" name="shipping_fee_vismin" inputMode="numeric" defaultValue={s.shippingFee.vismin} required />
            </Field>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>GCash</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-2">
            <Field label="GCash number" htmlFor="gcash_number" hint="Shown to customers who choose GCash at checkout.">
              <Input id="gcash_number" name="gcash_number" inputMode="tel" defaultValue={s.gcashNumber} required />
            </Field>
            <Field label="Account name" htmlFor="gcash_name">
              <Input id="gcash_name" name="gcash_name" defaultValue={s.gcashName} maxLength={80} required />
            </Field>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Stock</CardTitle>
          </CardHeader>
          <CardContent>
            <Field label="Low-stock level" htmlFor="low_stock_threshold" hint="Variants with this many or fewer left are listed on the dashboard.">
              <Input id="low_stock_threshold" name="low_stock_threshold" inputMode="numeric" defaultValue={s.lowStockThreshold} required className="sm:max-w-48" />
            </Field>
          </CardContent>
        </Card>
        <SubmitButton className="h-11 px-6">Save settings</SubmitButton>
      </ActionForm>
    </div>
  );
}
