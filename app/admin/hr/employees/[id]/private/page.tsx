import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Suspense } from "react";
import { FieldsForm, type FormField } from "@/components/forms/fields-form";
import { Crumbs, Facts } from "@/components/inventory/crumbs";
import { Card, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDateTime, formatManilaDay } from "@/lib/dates";
import { hrPowers } from "@/lib/hr/access";
import { savePrivateAction } from "@/lib/hr/actions";
import { PRIVATE_FIELDS } from "@/lib/hr/constants";
import { isUuid } from "@/lib/inventory/ids";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Private details" };

/**
 * Rule 55: one person's private details, for HR, payroll and the admin.
 * Rule 69: the database function that answers writes one audit row per call,
 * so every opening of this page is on record. Nothing here is put in an
 * address, a log or a message.
 */
async function PrivateDetails({ params }: Pick<PageProps<"/admin/hr/employees/[id]/private">, "params">) {
  const { id } = await params;
  const viewer = await requireAccess("/admin/hr");
  if (!isUuid(id)) notFound();
  const powers = hrPowers(viewer);
  if (!powers.readsPrivate) redirect("/no-access");
  const supabase = await createClient();
  const { data: employee } = await supabase.from("employees").select("id, full_name").eq("id", id).maybeSingle();
  if (!employee) notFound();
  const { data: details, error } = await supabase.rpc("read_employee_private", { p_employee_id: id });

  const trail = [
    { href: "/admin/hr/employees", label: "Employees" },
    { href: `/admin/hr/employees/${id}`, label: employee.full_name },
  ];
  if (error || !details) {
    return (
      <div className="space-y-6">
        <Crumbs trail={trail} />
        <Notice tone="error">The private details could not be opened. Reload the page to try again.</Notice>
      </div>
    );
  }
  const fields: FormField[] = PRIVATE_FIELDS.map((field) => ({ name: field.name, label: field.label, kind: field.kind, maxLength: field.max, optional: true, wide: field.wide }));
  const values = Object.fromEntries(PRIVATE_FIELDS.map((field) => [field.name, details[field.name] ?? ""]));

  return (
    <div className="space-y-6">
      <Crumbs trail={trail} />
      <PageHeading title={`Private details · ${employee.full_name}`} lead="Opening this page was written to the audit log. Do not copy these details anywhere they are not needed." />
      {powers.hr ? (
        <Card className="space-y-3">
          <FieldsForm action={savePrivateAction} fields={fields} values={values} hidden={{ employee_id: id }} submitLabel="Save private details" idPrefix="employee-private" />
          <p className="text-sm text-muted">
            {details.updated_at ? `Last changed ${formatManilaDateTime(details.updated_at)}. ` : ""}
            A change is written to the audit log by the name of the field only; the details themselves are never logged.
          </p>
        </Card>
      ) : (
        <Card className="space-y-3">
          <Facts rows={PRIVATE_FIELDS.map((field) => [field.label, field.kind === "date" && details[field.name] ? formatManilaDay(details[field.name] as string) : (details[field.name] ?? "")])} />
          <p className="text-sm text-muted">Payroll reads these details. HR changes them.</p>
        </Card>
      )}
    </div>
  );
}

export default function PrivateDetailsPage({ params }: PageProps<"/admin/hr/employees/[id]/private">) {
  return (
    <Suspense fallback={<Loading label="Opening the private details…" />}>
      <PrivateDetails params={params} />
    </Suspense>
  );
}
