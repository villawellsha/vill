import { Field, Input } from "@/components/ui/input";

/**
 * "Who did this": a text field that suggests the names on the HR staff list
 * (SPEC-07 section 6.5) and still takes any other name. With HR unreachable
 * or switched off the list is empty and it is a plain text field.
 */
export function StaffNameField({ id, name, label, names, defaultValue, hint, className, compact }: {
  id: string; name: string; label: string; names: string[]; defaultValue?: string; hint?: string; className?: string; compact?: boolean;
}) {
  const listId = `${id}-staff`;
  return (
    <Field label={label} htmlFor={id} className={className} hint={hint ?? (names.length > 0 ? "Pick a name from the staff list, or type another." : undefined)}>
      <Input id={id} name={name} list={names.length > 0 ? listId : undefined} defaultValue={defaultValue ?? ""} maxLength={80} autoComplete="off" className={compact ? "h-10" : undefined} />
      {names.length > 0 && (
        <datalist id={listId}>{names.map((n) => (<option key={n} value={n} />))}</datalist>
      )}
    </Field>
  );
}
