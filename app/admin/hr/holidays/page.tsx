import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { FieldsForm } from "@/components/forms/fields-form";
import { Fold } from "@/components/inventory/crumbs";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDay, manilaDate, weekdayOf } from "@/lib/dates";
import { hrPowers } from "@/lib/hr/access";
import { removeHolidayAction, saveHolidayAction } from "@/lib/hr/attendance-actions";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Holidays" };

const KIND = { regular: "Regular holiday", special: "Special day" } as const;

/** Rule 58: the list is typed by HR each year. None ships with the product. */
async function Holidays() {
  const viewer = await requireAccess("/admin/hr");
  const powers = hrPowers(viewer);
  const supabase = await createClient();
  const today = manilaDate(new Date());
  const { data: holidays, error } = await supabase.from("holidays").select("*").gte("holiday_date", `${Number(today.slice(0, 4)) - 1}-01-01`).order("holiday_date", { ascending: false }).limit(200);
  if (error || !holidays) return <Notice tone="error">The holidays could not be loaded. Reload the page to try again.</Notice>;
  return (
    <div className="space-y-4">
      {powers.hr ? (
        <Fold title="Add or change a holiday">
          <FieldsForm
            action={saveHolidayAction}
            fields={[
              { name: "holiday_date", label: "Date", kind: "date", hint: "A date already on the list is replaced." },
              { name: "kind", label: "Kind", kind: "select", options: [{ value: "regular", label: KIND.regular }, { value: "special", label: KIND.special }] },
              { name: "name", label: "Name", kind: "text", maxLength: 120, wide: true },
            ]}
            values={{ kind: "regular" }}
            submitLabel="Save holiday"
            idPrefix="holiday-new"
          />
        </Fold>
      ) : null}
      {holidays.length === 0 ? (
        <EmptyState title="No holiday listed">{powers.hr ? "Add this year's regular holidays and special days. The payroll export marks hours worked on them." : "HR has not listed the holidays yet."}</EmptyState>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
          {holidays.map((holiday) => (
            <li key={holiday.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
              <div className="min-w-0">
                <p className="break-words font-medium">{holiday.name}</p>
                <p className="text-muted">
                  {weekdayOf(holiday.holiday_date)}, {formatManilaDay(holiday.holiday_date)} · {KIND[holiday.kind]}
                </p>
              </div>
              {powers.hr ? (
                <ActionButton action={removeHolidayAction} hidden={{ holiday_date: holiday.holiday_date }} confirm="Remove this holiday from the list?">
                  Remove
                </ActionButton>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function HolidaysPage() {
  return (
    <>
      <PageHeading title="Holidays" lead="Regular holidays and special days, listed by HR. The payroll export marks the hours worked on them; it does not price them." />
      <Suspense fallback={<Loading label="Loading the holidays…" />}>
        <Holidays />
      </Suspense>
    </>
  );
}
