import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { EmploymentFields, OptionSelect, PersonalFields } from "@/components/employee-fields";
import { PageHeader } from "@/components/page-header";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/table";
import { manilaToday } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { nextEmployeeNo, referenceLists } from "@/lib/employees";
import { createEmployeeAction } from "../actions";

export const metadata = { title: "Add employee" };

export default async function NewEmployeePage() {
  const db = await getDb();
  const lists = await referenceLists(db);
  const suggestedNo = await nextEmployeeNo(db);
  const missing = [
    lists.departments.length === 0 && "a department",
    lists.positions.length === 0 && "a position",
    lists.schedules.length === 0 && "a work schedule",
  ].filter(Boolean);

  return (
    <>
      <PageHeader title="Add employee" />
      <Card>
        {missing.length > 0 ? (
          <EmptyState title={`Add ${missing.join(", ")} first.`}>
            <p className="mb-3">An employee needs a department, a position and a work schedule.</p>
            <Link href="/settings" className={buttonVariants({ size: "sm" })}>
              Go to settings
            </Link>
          </EmptyState>
        ) : (
          <CardContent>
            <ActionForm action={createEmployeeAction} className="space-y-6">
              <PersonalFields suggestedNo={suggestedNo} />
              <EmploymentFields lists={lists} today={manilaToday()} />
              <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <legend className="col-span-full mb-1 text-sm font-semibold">Position and pay</legend>
                <Field label="Department" htmlFor="department_id">
                  <OptionSelect id="department_id" name="department_id" options={lists.departments} placeholder="Choose…" />
                </Field>
                <Field label="Position" htmlFor="position_id">
                  <OptionSelect id="position_id" name="position_id" options={lists.positions} placeholder="Choose…" />
                </Field>
                <Field label="Monthly salary (₱)" htmlFor="base_monthly_salary">
                  <Input id="base_monthly_salary" name="base_monthly_salary" inputMode="decimal" placeholder="25,000.00" required autoComplete="off" />
                </Field>
              </fieldset>
              <div className="flex gap-2">
                <SubmitButton>Add employee</SubmitButton>
                <Link href="/employees" className={buttonVariants({ variant: "outline" })}>
                  Cancel
                </Link>
              </div>
            </ActionForm>
          </CardContent>
        )}
      </Card>
    </>
  );
}
