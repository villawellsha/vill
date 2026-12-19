import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FinanceNav } from "@/components/billing/finance-nav";
import { FieldsForm } from "@/components/forms/fields-form";
import { PrivateFileField } from "@/components/forms/private-file-field";
import { Fold } from "@/components/inventory/crumbs";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDay, manilaDate } from "@/lib/dates";
import { editExpenseAction, recordExpenseAction, voidExpenseAction } from "@/lib/expenses/actions";
import { categoriesFor, EXPENSE_CATEGORY_LABELS } from "@/lib/expenses/constants";
import { formatPesos } from "@/lib/money";
import { signedUrl } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Expenses" };

const SHOWN = 200;

/** Rules 72 to 74: what was spent, entered by the office, plus the cost of resolved tickets. */
async function Expenses() {
  const viewer = await requireAccess("/admin/finance");
  const supabase = await createClient();
  const [{ data: rows, error }, { data: properties }] = await Promise.all([
    // The row policy leaves payroll cost out for anyone who is not the admin or the payroll officer.
    supabase.from("expenses").select("*").order("expense_date", { ascending: false }).order("created_at", { ascending: false }).limit(SHOWN),
    supabase.from("properties").select("id, name").order("name"),
  ]);
  if (error || !rows) return <Notice tone="error">The expenses could not be loaded. Reload the page to try again.</Notice>;
  const propertyName = new Map((properties ?? []).map((property) => [property.id, property.name]));
  const links = new Map(
    await Promise.all(rows.filter((row) => row.receipt_path).map(async (row) => [row.id, await signedUrl(supabase, row.receipt_path as string)] as const)),
  );
  const categories = categoriesFor(viewer);
  const isAdmin = viewer.role === "admin";

  return (
    <div className="space-y-4">
      <Fold title="Record an expense">
          <FieldsForm
            action={recordExpenseAction}
            fields={[
              { name: "expense_date", label: "Date of the expense", kind: "date" },
              { name: "category", label: "Kind of expense", kind: "select", options: categories.map((category) => ({ value: category, label: EXPENSE_CATEGORY_LABELS[category] })) },
              { name: "property_id", label: "Property", kind: "select", optional: true, emptyLabel: "None: overhead", options: (properties ?? []).map((property) => ({ value: property.id, label: property.name })) },
              { name: "amount", label: "Amount (₱)", kind: "money" },
              { name: "description", label: "Note", kind: "text", maxLength: 500, optional: true, wide: true },
            ]}
            values={{ expense_date: manilaDate(new Date()), category: "supplies" }}
            submitLabel="Record expense"
            idPrefix="expense-new"
          >
            <PrivateFileField name="receipt_path" ownerId={viewer.id} folder="expenses" label="Receipt (optional)" hint="A JPG, PNG, WebP or PDF file under 8 MB. It is kept private. Not for payroll." id="expense-receipt" />
          </FieldsForm>
          <p className="mt-3 text-sm text-muted">
            The cost of a repair is not typed here: it comes from the maintenance ticket when the ticket is resolved.
            {categories.includes("payroll") ? " Payroll cost is entered as one expense per pay period; only the admin and the payroll officer see it." : ""}
          </p>
      </Fold>

      {rows.length === 0 ? (
        <EmptyState title="No expense yet">Expenses appear here once they are recorded, or when a maintenance ticket is resolved with a cost.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {rows.map((row) => (
            <li key={row.id}>
              <Card className="space-y-2">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <h2 className="font-medium">
                    {EXPENSE_CATEGORY_LABELS[row.category]} · {row.property_id ? (propertyName.get(row.property_id) ?? "Property") : "Overhead"}
                  </h2>
                  <p className={`font-medium tabular-nums ${row.status === "void" ? "line-through" : ""}`}>{formatPesos(row.amount_centavos)}</p>
                </div>
                <p className="text-sm text-muted">
                  {formatManilaDay(row.expense_date)}
                  {row.status === "void" ? ` · Void: ${row.void_reason}` : ""}
                </p>
                {row.description ? <p className="break-words text-sm">{row.description}</p> : null}
                <div className="flex flex-wrap gap-x-5 text-sm">
                  {row.ticket_id ? (
                    <Link href={`/admin/maintenance/${row.ticket_id}`} className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
                      Open the ticket
                    </Link>
                  ) : null}
                  {row.receipt_path && links.get(row.id) ? (
                    <a href={links.get(row.id) ?? ""} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
                      Open the receipt
                    </a>
                  ) : null}
                </div>
                {row.status === "active" ? (
                  <>
                    <Fold title="Change the note or the receipt">
                      <FieldsForm
                        action={editExpenseAction}
                        fields={[{ name: "description", label: "Note", kind: "text", maxLength: 500, optional: true, wide: true }]}
                        values={{ description: row.description }}
                        hidden={{ expense_id: row.id }}
                        submitLabel="Save"
                        idPrefix={`expense-edit-${row.id}`}
                        kind="secondary"
                      >
                        {row.category === "payroll" ? null : (
                          <PrivateFileField name="receipt_path" ownerId={viewer.id} folder="expenses" label="New receipt (optional)" hint="Replaces the receipt on this expense." id={`expense-receipt-${row.id}`} />
                        )}
                      </FieldsForm>
                    </Fold>
                    {row.ticket_id ? (
                      <p className="text-sm text-muted">This is the cost of a maintenance ticket. To change the amount, change the cost on the ticket.</p>
                    ) : isAdmin ? (
                      <Fold title="Void this expense">
                        <p className="mb-3 text-sm">An expense is corrected by voiding it and entering a new one. A void cannot be undone.</p>
                        <FieldsForm
                          action={voidExpenseAction}
                          fields={[{ name: "reason", label: "Why it is voided", kind: "text", maxLength: 300, wide: true }]}
                          hidden={{ expense_id: row.id }}
                          submitLabel="Void expense"
                          idPrefix={`expense-void-${row.id}`}
                          kind="secondary"
                        />
                      </Fold>
                    ) : (
                      <p className="text-sm text-muted">To correct the amount, date, kind or property, ask the admin to void this expense, then enter a new one.</p>
                    )}
                  </>
                ) : null}
              </Card>
            </li>
          ))}
        </ul>
      )}
      {rows.length === SHOWN ? <p className="text-sm text-muted">Showing the latest {SHOWN}. The expenses report has all of them for any period.</p> : null}
    </div>
  );
}

export default function ExpensesPage() {
  return (
    <>
      <PageHeading title="Expenses" lead="What was spent, by property or as overhead. Repair costs come from resolved maintenance tickets." />
      <FinanceNav />
      <Suspense fallback={<Loading label="Loading the expenses…" />}>
        <Expenses />
      </Suspense>
    </>
  );
}
