import Link from "next/link";
import { notFound } from "next/navigation";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { EmploymentFields, OptionSelect, PersonalFields } from "@/components/employee-fields";
import { PageHeader } from "@/components/page-header";
import { EmploymentBadge } from "@/components/status";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/input";
import { EmptyState, Table, Td, Th } from "@/components/ui/table";
import { formatDateShort, formatTimestamp, manilaToday } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { getEmployee, listDocuments, positionHistory, referenceLists, salaryHistory } from "@/lib/employees";
import { formatPeso, fullName } from "@/lib/format";
import { cn } from "@/lib/utils";
import {
  addDocumentAction,
  addPositionAction,
  addSalaryAction,
  removeDocumentAction,
  updateDetailsAction,
  updateEmploymentAction,
} from "../actions";
import { AttendanceTab } from "./attendance-tab";
import { LeaveTab } from "./leave-tab";

const TABS = [
  { key: "details", label: "Details" },
  { key: "employment", label: "Employment" },
  { key: "documents", label: "Documents" },
  { key: "attendance", label: "Attendance" },
  { key: "leave", label: "Leave" },
] as const;
type TabKey = (typeof TABS)[number]["key"];

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const employee = Number.isInteger(id) ? await getEmployee(await getDb(), id) : undefined;
  return { title: employee ? fullName(employee) : "Employee" };
}

export default async function EmployeePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const id = Number((await params).id);
  const sp = await searchParams;
  const db = await getDb();
  const employee = Number.isInteger(id) ? await getEmployee(db, id) : undefined;
  if (!employee) notFound();
  const tab: TabKey = TABS.some((t) => t.key === sp.tab) ? (sp.tab as TabKey) : "details";
  const today = manilaToday();

  return (
    <>
      <p className="mb-2 text-sm">
        <Link href="/employees" className="text-primary underline underline-offset-4">
          ← All employees
        </Link>
      </p>
      <PageHeader
        title={fullName(employee)}
        description={`${employee.employee_no} · ${employee.position_title}, ${employee.department_name}`}
      >
        <EmploymentBadge status={employee.employment_status} />
        {employee.date_separated && <span className="text-sm text-muted-foreground">Separated {formatDateShort(employee.date_separated)}</span>}
      </PageHeader>

      {sp.added && (
        <p role="status" className="mb-4 rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-900">
          <strong>Saved.</strong> Employee added.{sp.warn ? ` Check: ${sp.warn}` : ""}
        </p>
      )}

      <nav aria-label="Profile sections" className="mb-4 overflow-x-auto border-b border-border">
        <ul className="flex gap-1">
          {TABS.map((t) => (
            <li key={t.key}>
              <Link
                href={`/employees/${id}?tab=${t.key}`}
                aria-current={tab === t.key ? "page" : undefined}
                className={cn(
                  "flex h-10 items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium",
                  tab === t.key ? "border-primary text-primary" : "border-transparent text-muted-foreground hover:text-foreground",
                )}
              >
                {t.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>

      {tab === "details" && (
        <Card>
          <CardContent>
            <ActionForm key={employee.updated_at} action={updateDetailsAction.bind(null, id)} className="space-y-6">
              <PersonalFields employee={employee} />
              <SubmitButton>Save details</SubmitButton>
            </ActionForm>
          </CardContent>
        </Card>
      )}

      {tab === "employment" && <EmploymentTab id={id} today={today} />}

      {tab === "documents" && <DocumentsTab id={id} />}

      {tab === "attendance" && <AttendanceTab employee={employee} month={sp.month} today={today} />}

      {tab === "leave" && <LeaveTab employee={employee} year={sp.year} today={today} />}
    </>
  );
}

async function EmploymentTab({ id, today }: { id: number; today: string }) {
  const db = await getDb();
  const employee = (await getEmployee(db, id))!;
  const lists = await referenceLists(db);
  const salaries = await salaryHistory(db, id);
  const positions = await positionHistory(db, id);
  return (
    <div className="space-y-4">
      <Card>
        <CardContent>
          <ActionForm
            key={employee.updated_at}
            action={updateEmploymentAction.bind(null, id)}
            className="space-y-4"
          >
            <EmploymentFields employee={employee} lists={lists} today={today} />
            <p className="text-sm text-muted-foreground">
              Employees are never deleted. To end employment, set the status to Resigned and give the separation date.
            </p>
            <SubmitButton>Save employment</SubmitButton>
          </ActionForm>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Position history</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <Timeline
              items={positions.map((p) => ({
                id: p.id,
                date: p.effective_date,
                title: `${p.position_title}, ${p.department_name}`,
                note: p.note,
                future: p.effective_date > today,
              }))}
              empty="No position entries yet."
            />
            <ActionForm action={addPositionAction.bind(null, id)} resetOnSuccess className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
              <p className="col-span-full text-sm font-semibold">Add entry</p>
              <Field label="Effective date" htmlFor="pos_effective_date">
                <Input id="pos_effective_date" name="effective_date" type="date" defaultValue={today} required />
              </Field>
              <Field label="Department" htmlFor="pos_department_id">
                <OptionSelect id="pos_department_id" name="department_id" options={lists.departments} defaultValue={employee.department_id} />
              </Field>
              <Field label="Position" htmlFor="pos_position_id">
                <OptionSelect id="pos_position_id" name="position_id" options={lists.positions} defaultValue={employee.position_id} />
              </Field>
              <Field label="Note (optional)" htmlFor="pos_note">
                <Input id="pos_note" name="note" maxLength={200} placeholder="Promotion" />
              </Field>
              <div className="col-span-full">
                <SubmitButton size="sm">Add position entry</SubmitButton>
              </div>
            </ActionForm>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Salary history</CardTitle>
            <span className="text-sm text-muted-foreground">Current: {formatPeso(employee.base_monthly_salary)} a month</span>
          </CardHeader>
          <CardContent className="space-y-4">
            <Timeline
              items={salaries.map((s) => ({
                id: s.id,
                date: s.effective_date,
                title: formatPeso(s.monthly_salary),
                note: s.note,
                future: s.effective_date > today,
              }))}
              empty="No salary entries yet."
            />
            <ActionForm action={addSalaryAction.bind(null, id)} resetOnSuccess className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
              <p className="col-span-full text-sm font-semibold">Add entry</p>
              <Field label="Effective date" htmlFor="sal_effective_date">
                <Input id="sal_effective_date" name="effective_date" type="date" defaultValue={today} required />
              </Field>
              <Field label="Monthly salary (₱)" htmlFor="sal_monthly_salary">
                <Input id="sal_monthly_salary" name="monthly_salary" inputMode="decimal" placeholder="25,000.00" required autoComplete="off" />
              </Field>
              <Field label="Note (optional)" htmlFor="sal_note" className="sm:col-span-2">
                <Input id="sal_note" name="note" maxLength={200} placeholder="Annual increase" />
              </Field>
              <div className="col-span-full">
                <SubmitButton size="sm">Add salary entry</SubmitButton>
              </div>
            </ActionForm>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Timeline({ items, empty }: { items: { id: number; date: string; title: string; note: string; future: boolean }[]; empty: string }) {
  if (items.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ol className="space-y-3 border-l-2 border-border pl-4">
      {items.map((item) => (
        <li key={item.id} className="relative">
          <span aria-hidden="true" className="absolute -left-[1.4rem] top-1.5 size-2.5 rounded-full bg-primary" />
          <p className="tabular text-xs text-muted-foreground">
            {formatDateShort(item.date)}
            {item.future && " · not yet in effect"}
          </p>
          <p className="font-medium">{item.title}</p>
          {item.note && <p className="text-sm text-muted-foreground">{item.note}</p>}
        </li>
      ))}
    </ol>
  );
}

async function DocumentsTab({ id }: { id: number }) {
  const documents = await listDocuments(await getDb(), id);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Documents on file</CardTitle>
        <span className="text-sm text-muted-foreground">A list of names only. Files are kept outside this system.</span>
      </CardHeader>
      {documents.length === 0 ? (
        <EmptyState title="No documents listed yet.">Use the form below to note the first one, such as a signed contract.</EmptyState>
      ) : (
        <Table>
          <thead>
            <tr>
              <Th sticky>File name</Th>
              <Th>Note</Th>
              <Th>Added</Th>
              <Th>
                <span className="sr-only">Actions</span>
              </Th>
            </tr>
          </thead>
          <tbody>
            {documents.map((d) => (
              <tr key={d.id}>
                <Td sticky>{d.file_name}</Td>
                <Td>{d.note}</Td>
                <Td className="whitespace-nowrap">{formatTimestamp(d.added_at)}</Td>
                <Td>
                  <ActionForm action={removeDocumentAction.bind(null, id, d.id)} confirm={`Remove "${d.file_name}" from the list? This cannot be undone.`}>
                    <SubmitButton variant="outline" size="xs" pendingText="Removing…">
                      Remove
                    </SubmitButton>
                  </ActionForm>
                </Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <CardContent className="border-t border-border">
        <ActionForm action={addDocumentAction.bind(null, id)} resetOnSuccess className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
          <Field label="File name" htmlFor="file_name">
            <Input id="file_name" name="file_name" required maxLength={200} placeholder="Employment contract.pdf" />
          </Field>
          <Field label="Note (optional)" htmlFor="doc_note">
            <Input id="doc_note" name="note" maxLength={300} />
          </Field>
          <SubmitButton>Add to list</SubmitButton>
        </ActionForm>
      </CardContent>
    </Card>
  );
}
