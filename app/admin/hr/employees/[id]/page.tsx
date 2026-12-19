import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { FieldsForm } from "@/components/forms/fields-form";
import { EmployeeForm } from "@/components/hr/employee-form";
import { HrFileField } from "@/components/hr/hr-file-field";
import { Crumbs, Facts, Fold } from "@/components/inventory/crumbs";
import { Card, Loading, Notice, PageHeading, buttonClass } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDay, manilaDate } from "@/lib/dates";
import { hrPowers } from "@/lib/hr/access";
import { addCompensationAction, addDocumentAction, linkLoginAction, removeDocumentAction, unlinkLoginAction } from "@/lib/hr/actions";
import { DOCUMENT_KINDS, DOCUMENT_KIND_LABELS, PAY_TYPES, PAY_TYPE_LABELS } from "@/lib/hr/constants";
import { signedHrUrl } from "@/lib/hr/files";
import { isUuid } from "@/lib/inventory/ids";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Employee" };

async function Employee({ params }: Pick<PageProps<"/admin/hr/employees/[id]">, "params">) {
  const { id } = await params;
  const viewer = await requireAccess("/admin/hr");
  if (!isUuid(id)) notFound();
  const powers = hrPowers(viewer);
  const supabase = await createClient();
  // Row Level Security decides: a supervisor gets a row only for their own team, and so "not found" for anyone else.
  const { data: employee } = await supabase.from("employees").select("*").eq("id", id).maybeSingle();
  if (!employee) notFound();

  const [{ data: everyone }, { data: properties }, { data: loginEmail }, { data: pay }, { data: documents }] = await Promise.all([
    supabase.from("employees").select("id, full_name, status").order("full_name").limit(500),
    supabase.rpc("hr_properties"),
    powers.hr && employee.profile_id ? supabase.rpc("employee_login_email", { p_employee_id: id }) : Promise.resolve({ data: null }),
    // The row policies answer with nothing for a role that may not read pay or documents; the screen does not ask at all.
    powers.payroll
      ? supabase.from("compensation").select("*").eq("employee_id", id).order("effective_date", { ascending: false }).order("created_at", { ascending: false })
      : Promise.resolve({ data: null }),
    powers.hr ? supabase.from("employee_documents").select("*").eq("employee_id", id).order("created_at", { ascending: false }) : Promise.resolve({ data: null }),
  ]);
  const links = new Map(await Promise.all((documents ?? []).map(async (document) => [document.id, await signedHrUrl(supabase, document.file_path)] as const)));
  const nameOf = new Map((everyone ?? []).map((person) => [person.id, person.full_name]));
  const propertyName = new Map((properties ?? []).map((property) => [property.id, property.name]));
  const propertyOptions = (properties ?? []).map((property) => ({ value: property.id, label: property.name }));
  const supervisorOptions = (everyone ?? []).filter((person) => person.id !== id && person.status === "active").map((person) => ({ value: person.id, label: person.full_name }));
  const today = manilaDate(new Date());
  const inForce = (pay ?? []).find((row) => row.effective_date <= today);

  return (
    <div className="space-y-6">
      <Crumbs trail={[{ href: "/admin/hr/employees", label: "Employees" }]} />
      <PageHeading title={employee.full_name} lead={[employee.position || null, employee.status === "inactive" ? "Inactive" : "Active"].filter(Boolean).join(" · ")} />

      <Card className="space-y-3">
        <Facts
          rows={[
            ["Employee number", employee.employee_no],
            ["Position", employee.position],
            ["Works at", employee.property_id ? (propertyName.get(employee.property_id) ?? "A property") : "No one property"],
            ["Reports to", employee.supervisor_id ? (nameOf.get(employee.supervisor_id) ?? "Someone not shown to you") : "Nobody"],
            ["First day", employee.hired_on ? formatManilaDay(employee.hired_on) : ""],
            ...(employee.ended_on ? ([["Last day", formatManilaDay(employee.ended_on)]] as [string, string][]) : []),
            ["Login", employee.profile_id ? (powers.hr ? (loginEmail ?? "Linked") : "Linked") : "None linked"],
          ]}
        />
        {powers.hr ? (
          <Fold title="Change this record">
            <EmployeeForm employee={employee} properties={propertyOptions} supervisors={supervisorOptions} idPrefix="employee-edit" />
          </Fold>
        ) : null}
      </Card>

      {powers.hr ? (
        <Card className="space-y-3">
          <h2 className="font-medium">Login</h2>
          {employee.profile_id ? (
            <>
              <p className="text-sm">This record is linked to a login. The person uses staff self-service with it.</p>
              <ActionButton action={unlinkLoginAction} hidden={{ employee_id: id }} confirm="Remove the link? The person loses staff self-service. A role of Employee goes back to Tenant.">
                Remove the link
              </ActionButton>
            </>
          ) : (
            <>
              <p className="text-sm">
                The person first creates their own account on this site. Then type the email address they signed up with. A login whose role is Tenant becomes Employee; any other role stays as it is.
              </p>
              <FieldsForm
                action={linkLoginAction}
                fields={[{ name: "email", label: "Email address of the login", kind: "email", maxLength: 320, wide: true }]}
                hidden={{ employee_id: id }}
                submitLabel="Link this login"
                idPrefix="employee-link"
                kind="secondary"
              />
            </>
          )}
        </Card>
      ) : null}

      {powers.readsPrivate ? (
        <Card className="space-y-3">
          <h2 className="font-medium">Private details</h2>
          <p className="text-sm">
            Birth date, home address, government numbers and bank details. They are shown on their own page, and each time that page is opened it is written to the audit log with your name.
          </p>
          <Link href={`/admin/hr/employees/${id}/private`} prefetch={false} className={buttonClass("secondary")}>
            Open private details
          </Link>
        </Card>
      ) : null}

      {powers.payroll ? (
        <Card className="space-y-3">
          <h2 className="font-medium">Pay</h2>
          {!pay || pay.length === 0 ? (
            <p className="text-sm text-muted">No pay has been entered yet.</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {pay.map((row) => (
                <li key={row.id} className="py-2">
                  <p className="font-medium tabular-nums">
                    {formatPesos(row.rate_centavos)} {PAY_TYPE_LABELS[row.pay_type].toLowerCase()}
                    {inForce?.id === row.id ? <span className="ml-2 font-normal text-ok">In force now</span> : null}
                  </p>
                  <p className="break-words text-muted">
                    From {formatManilaDay(row.effective_date)}
                    {row.note ? ` · ${row.note}` : ""}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <Fold title="Add a pay row">
            <p className="mb-3 text-sm">A raise or any other change is a new row with the date it starts. Earlier rows are never edited or deleted.</p>
            <FieldsForm
              action={addCompensationAction}
              fields={[
                { name: "effective_date", label: "Starts on", kind: "date" },
                { name: "pay_type", label: "Paid", kind: "select", options: PAY_TYPES.map((type) => ({ value: type, label: PAY_TYPE_LABELS[type] })) },
                { name: "rate", label: "Amount (₱)", kind: "money" },
                { name: "note", label: "Note", kind: "text", maxLength: 300, optional: true },
              ]}
              values={{ effective_date: today, pay_type: "monthly" }}
              hidden={{ employee_id: id }}
              submitLabel="Add pay row"
              idPrefix="employee-pay"
              kind="secondary"
            />
          </Fold>
        </Card>
      ) : null}

      {powers.hr ? (
        <Card className="space-y-3">
          <h2 className="font-medium">Documents</h2>
          {!documents || documents.length === 0 ? (
            <p className="text-sm text-muted">No document yet.</p>
          ) : (
            <ul className="divide-y divide-line text-sm">
              {documents.map((document) => (
                <li key={document.id} className="space-y-1 py-2">
                  <p className="break-words font-medium">{document.title}</p>
                  <p className="text-muted">
                    {DOCUMENT_KIND_LABELS[document.kind]} · added {formatManilaDay(manilaDate(new Date(document.created_at)))} · {document.shared_with_employee ? "The employee sees it" : "HR only"}
                  </p>
                  <div className="flex flex-wrap items-center gap-x-5 gap-y-1">
                    {links.get(document.id) ? (
                      <a href={links.get(document.id) ?? ""} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
                        Open the file
                      </a>
                    ) : (
                      <span className="text-muted">The file could not be opened.</span>
                    )}
                    <ActionButton action={removeDocumentAction} hidden={{ document_id: document.id }} confirm="Remove this document and its file? This cannot be undone.">
                      Remove
                    </ActionButton>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <Fold title="Add a document">
            <FieldsForm
              action={addDocumentAction}
              fields={[
                { name: "title", label: "Title", kind: "text", maxLength: 200 },
                { name: "kind", label: "Kind", kind: "select", options: DOCUMENT_KINDS.map((kind) => ({ value: kind, label: DOCUMENT_KIND_LABELS[kind] })) },
                { name: "shared", label: "Who sees it", kind: "select", options: [{ value: "yes", label: "HR and the employee" }, { value: "no", label: "HR only" }] },
              ]}
              values={{ kind: "contract", shared: "yes" }}
              hidden={{ employee_id: id }}
              submitLabel="Add document"
              idPrefix="employee-document"
              kind="secondary"
            >
              <HrFileField name="file_path" employeeId={id} label="File" hint="A PDF, or a JPG, PNG or WebP photo, under 8 MB. It is kept in the HR storage, which office staff cannot open." id="employee-document-file" />
            </FieldsForm>
          </Fold>
        </Card>
      ) : null}

      {!powers.hr && !powers.payroll ? <Notice>You see this record because the person reports to you. Private details, pay and documents are not shown to supervisors.</Notice> : null}
    </div>
  );
}

export default function EmployeePage({ params }: PageProps<"/admin/hr/employees/[id]">) {
  return (
    <Suspense fallback={<Loading label="Loading the record…" />}>
      <Employee params={params} />
    </Suspense>
  );
}
