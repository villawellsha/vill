import type { Metadata } from "next";
import { Suspense } from "react";
import { FieldsForm } from "@/components/forms/fields-form";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDay, manilaDate } from "@/lib/dates";
import { hrPowers } from "@/lib/hr/access";
import { recordPayrollCostAction } from "@/lib/hr/period-actions";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Payroll cost" };

/**
 * Rule 73: what a payroll run cost, as an expense of category `payroll`. The
 * figure is typed by the payroll officer from the company's own payroll; this
 * site does not compute it. Only payroll and the admin record or read it (the
 * row policy of `expenses`).
 */
async function PayrollCost() {
  const viewer = await requireAccess("/admin/hr");
  if (!hrPowers(viewer).payroll) return <Notice tone="warn">Payroll cost is recorded and read by payroll and the admin.</Notice>;
  const supabase = await createClient();
  const [{ data: expenses, error }, { data: properties }] = await Promise.all([
    supabase.from("expenses").select("id, expense_date, property_id, amount_centavos, description, status, void_reason").eq("category", "payroll").order("expense_date", { ascending: false }).order("created_at", { ascending: false }).limit(100),
    supabase.rpc("hr_properties"),
  ]);
  if (error || !expenses) return <Notice tone="error">The payroll cost could not be loaded. Reload the page to try again.</Notice>;
  const property = new Map((properties ?? []).map((row) => [row.id, row.name]));
  return (
    <div className="space-y-6">
      <section className="space-y-3 rounded-lg border border-line bg-paper p-4">
        <h2 className="font-medium">Record a payroll cost</h2>
        <FieldsForm
          action={recordPayrollCostAction}
          fields={[
            { name: "expense_date", label: "Date paid", kind: "date" },
            { name: "amount", label: "Amount", kind: "money" },
            { name: "property_id", label: "Property", kind: "select", options: [{ value: "", label: "No one property (overhead)" }, ...(properties ?? []).map((row) => ({ value: row.id, label: row.name }))], wide: true },
            { name: "description", label: "Note", kind: "text", maxLength: 500, wide: true, hint: "For example the pay period it covers. No names or individual pay." },
          ]}
          values={{ expense_date: manilaDate(new Date()), property_id: "" }}
          submitLabel="Record"
          idPrefix="payroll-cost-new"
        />
        <p className="text-sm text-muted">The date, amount and property do not change afterwards. A wrong entry is voided by the admin and entered again. No file is attached to a payroll cost.</p>
      </section>
      <section className="space-y-2">
        <h2 className="font-medium">Recorded</h2>
        {expenses.length === 0 ? (
          <EmptyState title="None yet" />
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
            {expenses.map((row) => (
              <li key={row.id} className="px-4 py-3 text-sm">
                <p className="flex flex-wrap justify-between gap-x-4">
                  <span className="font-medium">{formatManilaDay(row.expense_date)}</span>
                  <span className={`tabular-nums ${row.status === "void" ? "text-muted line-through" : "font-medium"}`}>{formatPesos(row.amount_centavos)}</span>
                </p>
                <p className="break-words text-muted">
                  {row.property_id ? (property.get(row.property_id) ?? "A property") : "Overhead"}
                  {row.description ? ` · ${row.description}` : ""}
                  {row.status === "void" ? ` · Voided${row.void_reason ? `: ${row.void_reason}` : ""}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function PayrollCostPage() {
  return (
    <>
      <PageHeading title="Payroll cost" lead="The total a payroll run cost, for the expense reports. Typed from the company's payroll; not computed here." />
      <Suspense fallback={<Loading label="Loading the payroll cost…" />}>
        <PayrollCost />
      </Suspense>
    </>
  );
}
