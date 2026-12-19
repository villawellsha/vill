import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { FieldsForm } from "@/components/forms/fields-form";
import { Crumbs, Fold } from "@/components/inventory/crumbs";
import { buttonClass, Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDateTime, formatManilaDay, formatMinutes } from "@/lib/dates";
import { hrPowers } from "@/lib/hr/access";
import { PAY_TYPE_LABELS, PERIOD_STATUS } from "@/lib/hr/constants";
import { adjustmentText, ADJUSTMENT_ITEMS } from "@/lib/hr/payroll-export";
import { addAdjustmentAction, deletePayPeriodAction, lockPayPeriodAction, removeAdjustmentAction, setPayPeriodStatusAction } from "@/lib/hr/period-actions";
import { isUuid } from "@/lib/inventory/ids";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";
import type { PayrollPay, PeriodFigures } from "@/lib/supabase/database.types";

export const metadata: Metadata = { title: "Pay period" };

type Line = PeriodFigures & Partial<PayrollPay> & { key: string };

function plural(count: number, one: string, many: string) {
  return `${count} ${count === 1 ? one : many}`;
}

/** One employee's figures, in words. Zero figures are left out. */
function figures(line: Line): string[] {
  const parts = [plural(line.days_worked, "day worked", "days worked"), `${formatMinutes(line.regular_minutes)} regular`];
  const minutes: [number, string][] = [
    [line.late_minutes, "late"],
    [line.undertime_minutes, "undertime"],
    [line.overtime_ordinary_minutes, "overtime, ordinary day"],
    [line.overtime_rest_day_minutes, "overtime, rest day"],
    [line.overtime_regular_holiday_minutes, "overtime, regular holiday"],
    [line.overtime_special_holiday_minutes, "overtime, special day"],
    [line.regular_holiday_minutes, "worked on a regular holiday"],
    [line.special_holiday_minutes, "worked on a special day"],
  ];
  for (const [value, label] of minutes) if (value > 0) parts.push(`${formatMinutes(value)} ${label}`);
  if (line.absences > 0) parts.push(plural(line.absences, "absence", "absences"));
  if (line.paid_leave_days > 0) parts.push(plural(line.paid_leave_days, "paid leave day", "paid leave days"));
  if (line.unpaid_leave_days > 0) parts.push(plural(line.unpaid_leave_days, "unpaid leave day", "unpaid leave days"));
  return parts;
}

function Lines({ lines, showPay }: { lines: Line[]; showPay: boolean }) {
  if (lines.length === 0) return <EmptyState title="No employee in this period" />;
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
      {lines.map((line) => (
        <li key={line.key} className="space-y-0.5 px-4 py-3 text-sm">
          <p className="break-words font-medium">
            {line.full_name}
            {line.employee_no ? <span className="ml-2 font-normal text-muted">{line.employee_no}</span> : null}
          </p>
          <p className="break-words text-muted">{figures(line).join(" · ")}</p>
          {showPay ? (
            <p className="break-words">
              {line.pay_type && line.rate_centavos != null
                ? `Rate in force: ${formatPesos(line.rate_centavos)} ${PAY_TYPE_LABELS[line.pay_type].toLowerCase()}${line.compensation_effective_date ? `, since ${formatManilaDay(line.compensation_effective_date)}` : ""}`
                : "No pay row was in force. Add one on the employee's page; it will show in the next period."}
            </p>
          ) : null}
          {(line.adjustments ?? []).map((adjustment, index) => (
            <p key={index} className="break-words">
              Adjustment: {adjustmentText(adjustment)}
            </p>
          ))}
        </li>
      ))}
    </ul>
  );
}

async function Period({ params }: Pick<PageProps<"/admin/hr/periods/[id]">, "params">) {
  const { id } = await params;
  const viewer = await requireAccess("/admin/hr");
  if (!isUuid(id)) notFound();
  const powers = hrPowers(viewer);
  if (!powers.hr && !powers.payroll) return <Notice tone="warn">Pay periods are reviewed by HR and payroll.</Notice>;
  const supabase = await createClient();
  const { data: period } = await supabase.from("pay_periods").select("*").eq("id", id).maybeSingle();
  if (!period) notFound();
  const locked = period.status === "locked";

  const [{ data: adjustments }, { data: employees }, { data: blockers }, { data: preview }, { data: inputs }] = await Promise.all([
    supabase.from("payroll_adjustments").select("*").eq("pay_period_id", id).order("created_at"),
    supabase.from("employees").select("id, full_name").order("full_name").limit(1000),
    locked ? Promise.resolve({ data: null }) : supabase.rpc("pay_period_blockers", { p_period_id: id }),
    locked ? Promise.resolve({ data: null }) : supabase.rpc("pay_period_preview", { p_period_id: id }),
    // The row policy answers with nothing unless the viewer is payroll or the admin (rule 56).
    locked && powers.payroll ? supabase.from("payroll_inputs").select("*").eq("pay_period_id", id).order("full_name") : Promise.resolve({ data: null }),
  ]);
  const name = new Map((employees ?? []).map((employee) => [employee.id, employee.full_name]));
  const waiting = blockers ? blockers.corrections + blockers.overtime + blockers.leave : 0;
  const lines: Line[] = locked ? (inputs ?? []).map((row) => ({ ...row, key: row.id })) : (preview ?? []).map((row) => ({ ...row, key: row.employee_id }));

  return (
    <div className="space-y-6">
      <Card className="space-y-3">
        <h2 className="font-medium">
          {formatManilaDay(period.start_date)} to {formatManilaDay(period.end_date)} · {PERIOD_STATUS[period.status]}
        </h2>
        {locked ? (
          <>
            <p className="text-sm">
              Locked {period.locked_at ? formatManilaDateTime(period.locked_at) : ""}. Attendance, corrections, overtime, leave, schedules and holidays on these dates no longer change. A correction is entered as an adjustment in the next open pay period.
            </p>
            {powers.payroll ? (
              <>
                <a href={`/admin/hr/periods/${period.id}/csv`} className={buttonClass("primary")}>
                  Download the payroll inputs (CSV)
                </a>
                <p className="text-sm text-muted">The file holds each person&apos;s pay rate. Each download is written to the audit log. It contains no computed pay.</p>
              </>
            ) : (
              <p className="text-sm">The payroll inputs carry pay rates, so payroll or the admin downloads them.</p>
            )}
          </>
        ) : (
          <>
            {blockers?.not_over ? <Notice>This period has not ended yet. It can be locked after its last day.</Notice> : null}
            {waiting > 0 ? (
              <Notice tone="warn">
                Still waiting inside this period: {plural(blockers?.corrections ?? 0, "correction", "corrections")}, {plural(blockers?.overtime ?? 0, "overtime request", "overtime requests")}, {plural(blockers?.leave ?? 0, "leave request", "leave requests")}. Decide them before locking.
              </Notice>
            ) : null}
            {blockers && blockers.clocked_in > 0 ? <Notice tone="warn">{plural(blockers.clocked_in, "person is", "people are")} still clocked in on a date inside this period. Close that attendance with a correction before locking.</Notice> : null}
            <div className="flex flex-wrap gap-3">
              {period.status === "open" ? (
                <>
                  <ActionButton action={setPayPeriodStatusAction} hidden={{ period_id: period.id, status: "review" }} kind="primary">
                    Send to review
                  </ActionButton>
                  <ActionButton action={deletePayPeriodAction} hidden={{ period_id: period.id }} confirm="Remove this pay period? Nothing recorded on its dates is removed.">
                    Remove this period
                  </ActionButton>
                </>
              ) : (
                <>
                  {powers.payroll ? (
                    <ActionButton action={lockPayPeriodAction} hidden={{ period_id: period.id }} kind="primary" confirm="Lock this pay period? Nothing on its dates can change afterwards, and it cannot be unlocked.">
                      Lock and make the payroll inputs
                    </ActionButton>
                  ) : (
                    <p className="text-sm">Payroll or the admin locks the period.</p>
                  )}
                  <ActionButton action={setPayPeriodStatusAction} hidden={{ period_id: period.id, status: "open" }}>
                    Back to open
                  </ActionButton>
                </>
              )}
            </div>
          </>
        )}
      </Card>

      {locked && !powers.payroll ? null : (
        <section className="space-y-2">
          <h2 className="font-medium">{locked ? "Payroll inputs" : "Figures so far"}</h2>
          {locked ? null : <p className="text-sm text-muted">Worked out now from schedules, attendance, approved overtime and approved leave. They are fixed when the period is locked.</p>}
          <Lines lines={lines} showPay={locked} />
        </section>
      )}

      <section className="space-y-3">
        <h2 className="font-medium">Adjustments entered in this period</h2>
        <p className="text-sm text-muted">Corrections to dates in earlier, locked periods. They go out with this period&apos;s export and do not change its own figures.</p>
        {(adjustments ?? []).length === 0 ? (
          <p className="text-sm">None.</p>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
            {(adjustments ?? []).map((row) => (
              <li key={row.id} className="space-y-1 px-4 py-3 text-sm">
                <p className="break-words font-medium">{name.get(row.employee_id) ?? "An employee"}</p>
                <p className="break-words">{adjustmentText(row)}</p>
                {locked ? null : (
                  <ActionButton action={removeAdjustmentAction} hidden={{ adjustment_id: row.id }} confirm="Remove this adjustment?">
                    Remove
                  </ActionButton>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {locked && (employees ?? []).length > 0 ? (
        <Fold title="Enter a correction to this locked period">
          <p className="mb-3 text-sm">It is kept as an adjustment in the next open pay period. If there is none, make the next period first.</p>
          <FieldsForm
            action={addAdjustmentAction}
            fields={[
              { name: "employee_id", label: "Employee", kind: "select", options: (employees ?? []).map((employee) => ({ value: employee.id, label: employee.full_name })) },
              { name: "for_date", label: "Date being corrected", kind: "date" },
              { name: "item", label: "Which figure", kind: "select", options: Object.entries(ADJUSTMENT_ITEMS).map(([value, label]) => ({ value, label })), wide: true },
              { name: "direction", label: "What to do", kind: "select", options: [{ value: "add", label: "Add" }, { value: "take", label: "Take away" }] },
              { name: "amount", label: "By how much (minutes or days)", kind: "number" },
              { name: "note", label: "Why", kind: "text", maxLength: 300, wide: true },
            ]}
            values={{ for_date: period.end_date, direction: "add" }}
            submitLabel="Enter adjustment"
            idPrefix="adjustment-new"
            kind="secondary"
          />
        </Fold>
      ) : null}
    </div>
  );
}

export default function PeriodPage({ params }: PageProps<"/admin/hr/periods/[id]">) {
  return (
    <>
      <Crumbs trail={[{ href: "/admin/hr/periods", label: "Pay periods" }]} />
      <PageHeading title="Pay period" />
      <Suspense fallback={<Loading label="Loading the pay period…" />}>
        <Period params={params} />
      </Suspense>
    </>
  );
}
