import type { Metadata } from "next";
import { ActionForm, CheckboxField, FormMessage, SubmitButton, TextField } from "@/components/admin/form";
import { PageHeader } from "@/components/admin/ui";
import { getSettings } from "@/lib/repo/settings";
import { saveSettingsAction } from "../actions";

export const metadata: Metadata = { title: "Settings" };

const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function Group({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <fieldset className="rounded-lg border bg-card p-4 md:p-5">
      <legend className="px-1 font-semibold">{title}</legend>
      {description ? <p className="mb-3 text-sm text-muted-foreground">{description}</p> : null}
      <div className="grid gap-4 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

export default async function SettingsPage() {
  const s = await getSettings();
  const gcashUnset = /set me|X{2,}/i.test(s.gcash_number);
  return (
    <>
      <PageHeader title="Settings" description="Payment details, booking rules and the contact details shown on the website." />
      <ActionForm action={saveSettingsAction} className="max-w-3xl space-y-5">
        <Group
          title="GCash and deposit"
          description={
            gcashUnset
              ? "The GCash number is still the placeholder. Guests see it on their confirmation page, so set it before going live."
              : "Shown to guests on the confirmation page after they request a booking."
          }
        >
          <TextField name="gcash_name" label="GCash account name" optional defaultValue={s.gcash_name} />
          <TextField name="gcash_number" label="GCash number" defaultValue={s.gcash_number} />
          <TextField
            name="deposit_percent"
            label="Deposit (%)"
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            step={1}
            defaultValue={s.deposit_percent}
            hint="Share of the total that secures a date. Applies to new bookings only."
          />
        </Group>

        <Group title="Booking rules">
          <TextField
            name="buffer_hours"
            label="Turnover buffer (hours)"
            type="number"
            inputMode="decimal"
            min={0}
            max={48}
            step={0.5}
            defaultValue={s.buffer_hours}
            hint="Minimum gap between one booking ending and the next starting."
          />
          <fieldset className="sm:col-span-2">
            <legend className="text-sm font-medium">Days charged at the weekend rate</legend>
            <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-4">
              {DAYS.map((d, i) => (
                <CheckboxField key={d} name="weekend_days" value={String(i)} label={d} defaultChecked={s.weekend_days.includes(i)} />
              ))}
            </div>
          </fieldset>
          <CheckboxField
            name="rates_are_placeholder"
            label="Rates are placeholders: label prices on the website as sample rates"
            defaultChecked={s.rates_are_placeholder}
            className="sm:col-span-2"
          />
        </Group>

        <Group title="Contact details" description={`Business name: ${s.business_name}`}>
          <TextField name="address" label="Address" defaultValue={s.address} className="sm:col-span-2" />
          <TextField name="mobile_1" label="Mobile 1" type="tel" defaultValue={s.mobile_1} />
          <TextField name="mobile_2" label="Mobile 2" type="tel" optional defaultValue={s.mobile_2} />
          <TextField name="landline" label="Landline" type="tel" optional defaultValue={s.landline} />
          <TextField name="email" label="Email" type="email" defaultValue={s.email} />
          <TextField name="facebook_url" label="Facebook page URL" type="url" optional defaultValue={s.facebook_url} className="sm:col-span-2" />
          <TextField
            name="airbnb_url"
            label="Airbnb listing URL"
            type="url"
            optional
            defaultValue={s.airbnb_url}
            hint="If set, the website shows “Also on Airbnb”."
            className="sm:col-span-2"
          />
        </Group>

        <div className="space-y-3">
          <FormMessage />
          <SubmitButton>Save settings</SubmitButton>
        </div>
      </ActionForm>
    </>
  );
}
