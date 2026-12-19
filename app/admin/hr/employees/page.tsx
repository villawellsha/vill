import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { EmployeeForm } from "@/components/hr/employee-form";
import { Fold } from "@/components/inventory/crumbs";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { hrPowers } from "@/lib/hr/access";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Employees" };

/** Rule 55: a list never shows a private detail. Name, number, position and status only. */
async function Employees() {
  const viewer = await requireAccess("/admin/hr");
  const powers = hrPowers(viewer);
  const supabase = await createClient();
  const [{ data: employees, error }, { data: properties }] = await Promise.all([
    supabase.from("employees").select("*").order("status").order("full_name").limit(500),
    supabase.rpc("hr_properties"),
  ]);
  if (error || !employees) return <Notice tone="error">The employee records could not be loaded. Reload the page to try again.</Notice>;
  const propertyOptions = (properties ?? []).map((property) => ({ value: property.id, label: property.name }));
  const supervisorOptions = employees.filter((employee) => employee.status === "active").map((employee) => ({ value: employee.id, label: employee.full_name }));

  return (
    <div className="space-y-4">
      {powers.hr ? (
        <Fold title="Add an employee">
          <EmployeeForm properties={propertyOptions} supervisors={supervisorOptions} idPrefix="employee-new" />
          <p className="mt-3 text-sm text-muted">A record needs no login. Link one later, from the record, when the person has created an account.</p>
        </Fold>
      ) : null}
      {employees.length === 0 ? (
        <EmptyState title="No employee record yet">{powers.hr ? "Add the first one above." : "Records appear here once HR adds them."}</EmptyState>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
          {employees.map((employee) => (
            <li key={employee.id} className="px-4 py-3 text-sm">
              <Link href={`/admin/hr/employees/${employee.id}`} className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-2">
                {employee.full_name}
              </Link>
              <p className="break-words text-muted">
                {[employee.employee_no ? `No. ${employee.employee_no}` : null, employee.position || null, employee.status === "inactive" ? "Inactive" : null, employee.profile_id ? null : "No login linked"]
                  .filter(Boolean)
                  .join(" · ") || "Active"}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function EmployeesPage() {
  return (
    <>
      <PageHeading title="Employees" lead="One record per person who works for the business. Private details and pay are kept apart and shown only to the roles allowed to see them." />
      <Suspense fallback={<Loading label="Loading the employees…" />}>
        <Employees />
      </Suspense>
    </>
  );
}
