"use client";

import { useState } from "react";
import {
  ActionForm,
  FormMessage,
  SelectField,
  SubmitButton,
  TextField,
  TextareaField,
} from "@/components/admin/form";
import { Label, Select } from "@/components/ui/input";
import { BOOKING_SOURCES, OCCASIONS, type PackageKind } from "@/lib/types";
import { createBookingAction } from "../../actions";

interface PackageOption {
  id: number;
  name: string;
  kind: PackageKind;
  max_pax: number;
  included_pax: number;
  active: boolean;
  window: string;
}

export interface Prefill {
  date?: string;
  check_out?: string;
  name?: string;
  mobile?: string;
  email?: string;
  occasion?: string;
  pax?: string;
  requests?: string;
  inquiry?: string;
  package_id?: number;
}

const SOURCE_LABEL: Record<string, string> = {
  website: "Website",
  facebook: "Facebook / Messenger",
  phone: "Phone call",
  walk_in: "Walk-in",
  airbnb: "Airbnb",
  other: "Other",
};

export function NewBookingForm({ packages, prefill }: { packages: PackageOption[]; prefill: Prefill }) {
  const [packageId, setPackageId] = useState<number>(prefill.package_id ?? packages[0].id);
  const pkg = packages.find((p) => p.id === packageId) ?? packages[0];

  return (
    <ActionForm
      action={createBookingAction}
      hidden={{ kind: pkg.kind, ...(prefill.inquiry ? { inquiry: prefill.inquiry } : {}) }}
      className="grid max-w-3xl gap-4 sm:grid-cols-2"
    >
      <div className="space-y-1.5 sm:col-span-2">
        <Label htmlFor="package_id">Package</Label>
        <Select id="package_id" name="package_id" value={packageId} onChange={(e) => setPackageId(Number(e.target.value))} aria-describedby="package-hint">
          {packages.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.kind === "stay" ? "stay" : "event"}){p.active ? "" : " · inactive"}
            </option>
          ))}
        </Select>
        <p id="package-hint" className="text-sm text-muted-foreground">
          {pkg.window} · {pkg.included_pax} guests included, up to {pkg.max_pax}
        </p>
      </div>

      {pkg.kind === "stay" ? (
        <>
          <TextField key="check_in" name="check_in" label="Check-in date" type="date" defaultValue={prefill.date} />
          <TextField key="check_out" name="check_out" label="Check-out date" type="date" defaultValue={prefill.check_out} />
        </>
      ) : (
        <TextField key="date" name="date" label="Event date" type="date" defaultValue={prefill.date} className="sm:col-span-2" />
      )}

      <TextField name="pax" label="Guests" type="number" inputMode="numeric" min={1} max={pkg.max_pax} step={1} defaultValue={prefill.pax} />
      <SelectField
        name="occasion"
        label="Occasion"
        defaultValue={prefill.occasion ?? (pkg.kind === "stay" ? "stay" : "birthday")}
        options={OCCASIONS.map((o) => ({ value: o.slug, label: o.singular }))}
      />
      <TextField name="guest_name" label="Guest name" autoComplete="off" defaultValue={prefill.name} />
      <TextField name="mobile" label="Mobile" type="tel" inputMode="tel" hint="09XXXXXXXXX or +639XXXXXXXXX" defaultValue={prefill.mobile} />
      <TextField name="email" label="Email" type="email" optional defaultValue={prefill.email} className="sm:col-span-2" />
      <TextareaField name="requests" label="Special requests / notes" optional defaultValue={prefill.requests} className="sm:col-span-2" />

      <SelectField
        name="source"
        label="Where did this booking come from?"
        defaultValue="phone"
        options={BOOKING_SOURCES.map((s) => ({ value: s, label: SOURCE_LABEL[s] }))}
      />
      <SelectField
        name="status"
        label="Save as"
        defaultValue="confirmed"
        hint="Confirmed holds the date. Pending does not."
        options={[
          { value: "confirmed", label: "Confirmed" },
          { value: "pending", label: "Pending" },
        ]}
      />

      <TextField
        name="price_override"
        label="Price override (₱)"
        type="number"
        inputMode="numeric"
        min={0}
        step={1}
        optional
        hint="Leave blank to use the package rate."
      />
      <TextField name="price_override_note" label="Why the price was changed" optional hint="Required with an override." />

      <div className="space-y-3 sm:col-span-2">
        <FormMessage />
        <SubmitButton pendingText="Checking the date…">Save booking</SubmitButton>
      </div>
    </ActionForm>
  );
}
