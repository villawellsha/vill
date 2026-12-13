import { Field, Input, Select, Textarea } from "@/components/ui/input";
import type { Employee, Option } from "@/lib/employees";
import { formatGovId } from "@/lib/format";

type Lists = { departments: Option[]; positions: Option[]; schedules: (Option & { is_default: number })[] };

export function PersonalFields({ employee, suggestedNo }: { employee?: Employee; suggestedNo?: string }) {
  const e = employee;
  return (
    <>
      <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <legend className="col-span-full mb-1 text-sm font-semibold">Personal</legend>
        <Field label="Employee number" htmlFor="employee_no" hint={suggestedNo ? "Suggested from the last number used." : undefined}>
          <Input id="employee_no" name="employee_no" defaultValue={e?.employee_no ?? suggestedNo} required maxLength={30} />
        </Field>
        <Field label="First name" htmlFor="first_name">
          <Input id="first_name" name="first_name" defaultValue={e?.first_name} required maxLength={80} autoComplete="off" />
        </Field>
        <Field label="Middle name (optional)" htmlFor="middle_name">
          <Input id="middle_name" name="middle_name" defaultValue={e?.middle_name ?? ""} maxLength={80} autoComplete="off" />
        </Field>
        <Field label="Last name" htmlFor="last_name">
          <Input id="last_name" name="last_name" defaultValue={e?.last_name} required maxLength={80} autoComplete="off" />
        </Field>
        <Field label="Birth date (optional)" htmlFor="birth_date">
          <Input id="birth_date" name="birth_date" type="date" defaultValue={e?.birth_date ?? ""} />
        </Field>
      </fieldset>
      <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <legend className="col-span-full mb-1 text-sm font-semibold">Contact</legend>
        <Field label="Email (optional)" htmlFor="email">
          <Input id="email" name="email" type="email" defaultValue={e?.email ?? ""} maxLength={120} autoComplete="off" />
        </Field>
        <Field label="Mobile (optional)" htmlFor="mobile">
          <Input id="mobile" name="mobile" type="tel" defaultValue={e?.mobile ?? ""} maxLength={30} autoComplete="off" />
        </Field>
        <Field label="Address (optional)" htmlFor="address" className="sm:col-span-2 lg:col-span-3">
          <Textarea id="address" name="address" defaultValue={e?.address ?? ""} maxLength={300} rows={2} />
        </Field>
      </fieldset>
      <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="col-span-full mb-1 text-sm font-semibold">
          Government numbers <span className="font-normal text-muted-foreground">(optional; dashes are fine)</span>
        </legend>
        <Field label="SSS" htmlFor="sss_no" hint="10 digits">
          <Input id="sss_no" name="sss_no" inputMode="numeric" defaultValue={formatGovId("sss", e?.sss_no)} autoComplete="off" />
        </Field>
        <Field label="PhilHealth" htmlFor="philhealth_no" hint="12 digits">
          <Input id="philhealth_no" name="philhealth_no" inputMode="numeric" defaultValue={formatGovId("philhealth", e?.philhealth_no)} autoComplete="off" />
        </Field>
        <Field label="Pag-IBIG" htmlFor="pagibig_no" hint="12 digits">
          <Input id="pagibig_no" name="pagibig_no" inputMode="numeric" defaultValue={formatGovId("pagibig", e?.pagibig_no)} autoComplete="off" />
        </Field>
        <Field label="TIN" htmlFor="tin" hint="9 or 12 digits">
          <Input id="tin" name="tin" inputMode="numeric" defaultValue={formatGovId("tin", e?.tin)} autoComplete="off" />
        </Field>
      </fieldset>
    </>
  );
}

export function EmploymentFields({ employee, lists, today }: { employee?: Employee; lists: Lists; today: string }) {
  const e = employee;
  const defaultSchedule = lists.schedules.find((s) => s.is_default)?.id ?? lists.schedules[0]?.id;
  return (
    <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      <legend className="col-span-full mb-1 text-sm font-semibold">Employment</legend>
      <Field label="Status" htmlFor="employment_status">
        <Select id="employment_status" name="employment_status" defaultValue={e?.employment_status ?? "probationary"}>
          <option value="probationary">Probationary</option>
          <option value="regular">Regular</option>
          <option value="resigned">Resigned</option>
        </Select>
      </Field>
      <Field label="Work schedule" htmlFor="schedule_id">
        <Select id="schedule_id" name="schedule_id" defaultValue={e?.schedule_id ?? defaultSchedule} required>
          {lists.schedules.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Date hired" htmlFor="date_hired">
        <Input id="date_hired" name="date_hired" type="date" defaultValue={e?.date_hired ?? today} required />
      </Field>
      <Field label="Separation date" htmlFor="date_separated" hint="Required when the status is Resigned.">
        <Input id="date_separated" name="date_separated" type="date" defaultValue={e?.date_separated ?? ""} />
      </Field>
    </fieldset>
  );
}

export function OptionSelect({ id, name, options, defaultValue, placeholder }: { id: string; name: string; options: Option[]; defaultValue?: number; placeholder?: string }) {
  return (
    <Select id={id} name={name} defaultValue={defaultValue ?? ""} required>
      {placeholder && <option value="">{placeholder}</option>}
      {options.map((o) => (
        <option key={o.id} value={o.id}>
          {o.label}
        </option>
      ))}
    </Select>
  );
}
