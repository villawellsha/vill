"use client";

import {
  ActionForm,
  CheckboxField,
  FormMessage,
  SelectField,
  SubmitButton,
  TextField,
  TextareaField,
} from "@/components/admin/form";
import { OCCASIONS, type Package } from "@/lib/types";
import { savePackageAction } from "@/app/admin/(panel)/actions";

export function PackageForm({ pkg }: { pkg?: Package }) {
  return (
    <ActionForm action={savePackageAction} hidden={pkg ? { id: pkg.id } : undefined} className="grid max-w-3xl gap-4 sm:grid-cols-2">
      <TextField name="name" label="Name" defaultValue={pkg?.name} />
      <TextField name="slug" label="Slug (web address)" hint="Lowercase with dashes, e.g. day-event" defaultValue={pkg?.slug} />
      <SelectField
        name="kind"
        label="Kind"
        defaultValue={pkg?.kind ?? "event"}
        hint="Event: one date. Stay: check-in and check-out, priced per night."
        options={[
          { value: "event", label: "Event" },
          { value: "stay", label: "Stay" },
        ]}
      />
      <TextField name="sort" label="Order on the site" type="number" inputMode="numeric" min={0} step={1} defaultValue={pkg?.sort ?? 0} hint="Lower numbers show first." />
      <TextField name="tagline" label="Tagline" optional defaultValue={pkg?.tagline} className="sm:col-span-2" />
      <TextareaField name="description" label="Description" optional defaultValue={pkg?.description} className="sm:col-span-2" />

      <fieldset className="sm:col-span-2">
        <legend className="text-sm font-medium">Occasions this package suits</legend>
        <div className="grid grid-cols-2 gap-x-4 sm:grid-cols-3">
          {OCCASIONS.map((o) => (
            <CheckboxField key={o.slug} name="occasions" value={o.slug} label={o.label} defaultChecked={pkg?.occasions.includes(o.slug)} />
          ))}
        </div>
      </fieldset>

      <TextField name="start_time" label="Start / check-in time" type="time" defaultValue={pkg?.start_time ?? "08:00"} />
      <TextField name="end_time" label="End / check-out time" type="time" defaultValue={pkg?.end_time ?? "17:00"} />
      <TextField
        name="end_day_offset"
        label="Event ends how many days later?"
        type="number"
        inputMode="numeric"
        min={0}
        max={7}
        step={1}
        defaultValue={pkg?.end_day_offset ?? 0}
        hint="0 = same day. 1 = ends after midnight. Ignored for stays."
        className="sm:col-span-2"
      />

      <TextField name="included_pax" label="Guests included" type="number" inputMode="numeric" min={1} step={1} defaultValue={pkg?.included_pax} />
      <TextField name="max_pax" label="Maximum guests" type="number" inputMode="numeric" min={1} step={1} defaultValue={pkg?.max_pax} />
      <TextField name="base_rate" label="Weekday rate (₱)" type="number" inputMode="numeric" min={0} step={1} defaultValue={pkg?.base_rate} hint="Per event, or per night for a stay." />
      <TextField name="weekend_rate" label="Weekend rate (₱)" type="number" inputMode="numeric" min={0} step={1} defaultValue={pkg?.weekend_rate} hint="Weekend days are set in Settings." />
      <TextField
        name="extra_pax_fee"
        label="Fee per extra guest (₱)"
        type="number"
        inputMode="numeric"
        min={0}
        step={1}
        defaultValue={pkg?.extra_pax_fee ?? 0}
        hint="Per guest above 'guests included' (per night for a stay)."
        className="sm:col-span-2"
      />

      <TextareaField
        name="inclusions"
        label="Inclusions"
        hint="One per line. Remove the “[Sample]” prefix once you have confirmed an item."
        defaultValue={pkg?.inclusions.join("\n")}
        rows={6}
        className="sm:col-span-2"
      />
      <TextareaField
        name="photos"
        label="Photos"
        hint="One path or URL per line, e.g. /images/day-event-1.jpg. The first is the cover."
        defaultValue={pkg?.photos.join("\n")}
        rows={3}
        className="sm:col-span-2"
      />

      <CheckboxField name="active" label="Active: shown on the website and bookable" defaultChecked={pkg ? pkg.active : true} className="sm:col-span-2" />

      <div className="space-y-3 sm:col-span-2">
        <FormMessage />
        <SubmitButton>{pkg ? "Save package" : "Create package"}</SubmitButton>
      </div>
    </ActionForm>
  );
}
