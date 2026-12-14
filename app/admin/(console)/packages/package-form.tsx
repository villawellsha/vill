import { ActionForm, SubmitButton } from "@/components/action-form";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import type { PackageView } from "@/lib/catalog";
import type { Hall } from "@/lib/types";
import { savePackageAction } from "./actions";

export function PackageForm({ pkg, halls }: { pkg: PackageView | null; halls: Hall[] }) {
  return (
    <ActionForm action={savePackageAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {pkg && <input type="hidden" name="id" value={pkg.id} />}
      <Field label="Name" htmlFor="name" className="sm:col-span-2"><Input id="name" name="name" defaultValue={pkg?.name} required maxLength={80} /></Field>
      <Field label="Code" htmlFor="code" hint={pkg ? "Used in links. Cannot be changed." : "Short, for links: for example garden"}>
        <Input id="code" name="code" defaultValue={pkg?.code} readOnly={Boolean(pkg)} required className={pkg ? "bg-muted" : ""} />
      </Field>
      <Field label="Group" htmlFor="group">
        <Select id="group" name="group" defaultValue={pkg?.group_name ?? "celebrate"}><option value="celebrate">Celebrate</option><option value="stay">Stay</option></Select>
      </Field>
      <Field label="Summary" htmlFor="summary" className="sm:col-span-2 lg:col-span-4"><Input id="summary" name="summary" defaultValue={pkg?.summary} maxLength={300} /></Field>
      <Field label="What is included" htmlFor="inclusions" hint="One per line. Only state what the villa really provides." className="sm:col-span-2 lg:col-span-4">
        <Textarea id="inclusions" name="inclusions" defaultValue={pkg?.inclusionList.join("\n")} className="min-h-28" />
      </Field>
      <Field label="Fewest guests" htmlFor="minGuests"><Input id="minGuests" name="minGuests" inputMode="numeric" defaultValue={pkg?.min_guests} required /></Field>
      <Field label="Most guests" htmlFor="maxGuests"><Input id="maxGuests" name="maxGuests" inputMode="numeric" defaultValue={pkg?.max_guests} required /></Field>
      <Field label="Hall" htmlFor="hallId">
        <Select id="hallId" name="hallId" defaultValue={pkg?.hall_id ?? ""}>
          <option value="">No hall</option>
          {halls.map((h) => (<option key={h.id} value={h.id}>{h.name}</option>))}
        </Select>
      </Field>
      <Field label="Guest rooms needed" htmlFor="roomsNeeded"><Input id="roomsNeeded" name="roomsNeeded" inputMode="numeric" defaultValue={pkg?.rooms_needed ?? 0} required /></Field>
      <Field label="Pricing" htmlFor="pricing">
        <Select id="pricing" name="pricing" defaultValue={pkg?.pricing ?? "flat"}>
          <option value="flat">Flat total</option>
          <option value="per_guest">Per guest</option>
          <option value="base_plus_extra">Base price plus extra guests</option>
        </Select>
      </Field>
      <Field label="Price (₱)" htmlFor="price" hint="Flat total, per-guest rate, or base price"><Input id="price" name="price" inputMode="numeric" defaultValue={pkg?.price} required /></Field>
      <Field label="Guests covered by base" htmlFor="baseGuests" hint="Base plus extra only"><Input id="baseGuests" name="baseGuests" inputMode="numeric" defaultValue={pkg?.base_guests ?? ""} /></Field>
      <Field label="Extra-guest fee (₱)" htmlFor="extraGuestFee" hint="Base plus extra only"><Input id="extraGuestFee" name="extraGuestFee" inputMode="numeric" defaultValue={pkg?.extra_guest_fee ?? ""} /></Field>
      <Field label="Damage deposit (₱)" htmlFor="damageDeposit"><Input id="damageDeposit" name="damageDeposit" inputMode="numeric" defaultValue={pkg?.damage_deposit ?? 0} required /></Field>
      <Field label="Order on the site" htmlFor="sortOrder"><Input id="sortOrder" name="sortOrder" inputMode="numeric" defaultValue={pkg?.sort_order ?? 10} /></Field>
      <label className="flex items-center gap-2 self-end pb-2.5 sm:col-span-2">
        <input type="checkbox" name="active" defaultChecked={pkg ? pkg.active === 1 : true} className="h-4 w-4 accent-[var(--primary)]" />
        <span>Active: guests can see and book it</span>
      </label>
      <div className="sm:col-span-2 lg:col-span-4">
        <SubmitButton>{pkg ? "Save package" : "Add package"}</SubmitButton>
        <p className="mt-2 text-xs text-muted-foreground">Price changes apply to new bookings only. Existing bookings keep the price they were made at.</p>
      </div>
    </ActionForm>
  );
}
