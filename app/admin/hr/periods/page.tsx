import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FieldsForm } from "@/components/forms/fields-form";
import { Fold } from "@/components/inventory/crumbs";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { addDays, formatManilaDay, manilaDate } from "@/lib/dates";
import { hrPowers } from "@/lib/hr/access";
import { PERIOD_STATUS } from "@/lib/hr/constants";
import { savePayPeriodAction } from "@/lib/hr/period-actions";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Pay periods" };

/** Rule 66: a start, an end and a status; periods do not overlap. */
async function Periods() {
  const viewer = await requireAccess("/admin/hr");
  const powers = hrPowers(viewer);
  const supabase = await createClient();
  const { data: periods, error } = await supabase.from("pay_periods").select("*").order("start_date", { ascending: false }).limit(100);
  if (error || !periods) return <Notice tone="error">The pay periods could not be loaded. Reload the page to try again.</Notice>;
  const today = manilaDate(new Date());
  const next = periods.length > 0 ? addDays(periods[0].end_date, 1) : "";
  const office = powers.hr || powers.payroll;
  return (
    <div className="space-y-4">
      {office ? (
        <Fold title="Make a pay period" open={periods.length === 0}>
          <FieldsForm
            action={savePayPeriodAction}
            fields={[
              { name: "start_date", label: "First day", kind: "date" },
              { name: "end_date", label: "Last day", kind: "date", hint: "At most 62 days. It cannot overlap another pay period." },
            ]}
            values={{ start_date: next }}
            submitLabel="Make pay period"
            idPrefix="period-new"
          />
        </Fold>
      ) : null}
      {periods.length === 0 ? (
        <EmptyState title="No pay period yet">{office ? "Make the first one with the company's own cut-off dates. None ships with the product." : "HR or payroll has not made a pay period yet."}</EmptyState>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
          {periods.map((period) => (
            <li key={period.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-3 text-sm">
              <div className="min-w-0">
                {office ? (
                  <Link href={`/admin/hr/periods/${period.id}`} className="font-medium text-brand underline underline-offset-2">
                    {formatManilaDay(period.start_date)} to {formatManilaDay(period.end_date)}
                  </Link>
                ) : (
                  <span className="font-medium">
                    {formatManilaDay(period.start_date)} to {formatManilaDay(period.end_date)}
                  </span>
                )}
                <p className="text-muted">
                  {PERIOD_STATUS[period.status]}
                  {period.status === "open" && period.end_date < today ? " · ended, ready for review" : ""}
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function PeriodsPage() {
  return (
    <>
      <PageHeading title="Pay periods" lead="Open, then in review, then locked. Locking freezes the attendance, overtime and leave inside the period and makes the payroll inputs. This site does not compute pay." />
      <Suspense fallback={<Loading label="Loading the pay periods…" />}>
        <Periods />
      </Suspense>
    </>
  );
}
