import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FieldsForm, type FormField } from "@/components/forms/fields-form";
import { Fold } from "@/components/inventory/crumbs";
import { EmptyState, Loading, Notice, PageHeading, buttonClass } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDateTime } from "@/lib/dates";
import { createInquiryAction } from "@/lib/leads/actions";
import { INQUIRY_SOURCE_LABELS, INQUIRY_STATUSES, INQUIRY_STATUS_LABELS, STAFF_INQUIRY_SOURCES } from "@/lib/leads/constants";
import { listOfficeStaff, listPlaces, placeLabel } from "@/lib/leads/queries";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Leads" };

/** Stages still being worked are open; finished ones are folded. */
const OPEN_BY_DEFAULT = new Set(["new", "contacted", "viewing"]);

async function Board() {
  await requireAccess("/admin/leads");
  const supabase = await createClient();
  const [{ data: inquiries, error }, places, staff] = await Promise.all([
    supabase
      .from("inquiries")
      .select("id, name, unit_id, bed_id, source, status, assigned_to, lost_reason, created_at")
      .order("created_at", { ascending: false })
      .limit(400),
    listPlaces(supabase),
    listOfficeStaff(supabase),
  ]);
  if (error || !inquiries) return <Notice tone="error">The inquiries could not be loaded. Reload the page to try again.</Notice>;
  const staffName = new Map(staff.map((person) => [person.id, person.label]));

  const fields: FormField[] = [
    { name: "name", label: "Name", kind: "text", maxLength: 200 },
    { name: "source", label: "How they reached us", kind: "select", options: STAFF_INQUIRY_SOURCES.map((source) => ({ value: source, label: INQUIRY_SOURCE_LABELS[source] })) },
    { name: "mobile", label: "Mobile number", kind: "tel", maxLength: 40, hint: "A mobile number or an email address." },
    { name: "email", label: "Email address", kind: "email", maxLength: 320, optional: true },
    { name: "target", label: "Place they asked about", kind: "select", emptyLabel: "No particular place", options: places, wide: true, optional: true },
    { name: "message", label: "What they asked", kind: "textarea", maxLength: 2000, wide: true, optional: true },
    { name: "notes", label: "Notes for staff", kind: "textarea", maxLength: 2000, wide: true, optional: true },
  ];

  return (
    <div className="space-y-4">
      <p>
        <Link href="/admin/leads/viewings" className={buttonClass("secondary")}>
          Viewing calendar and times
        </Link>
      </p>

      <Fold title="Add an inquiry (walk-in, phone call, message)">
        <FieldsForm action={createInquiryAction} fields={fields} values={{ source: "walk_in" }} submitLabel="Add inquiry" idPrefix="new-inquiry" />
      </Fold>

      {inquiries.length === 0 ? (
        <EmptyState title="No inquiries yet">Questions sent from a listing page appear here, and you can add walk-ins and phone calls above.</EmptyState>
      ) : (
        INQUIRY_STATUSES.map((status) => {
          const rows = inquiries.filter((inquiry) => inquiry.status === status);
          return (
            <details key={status} open={OPEN_BY_DEFAULT.has(status) && rows.length > 0} className="rounded-lg border border-line bg-paper">
              <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 px-4 font-medium">
                <span>{INQUIRY_STATUS_LABELS[status]}</span>
                <span className="rounded-full border border-line bg-wash px-2 py-0.5 text-xs text-muted">{rows.length}</span>
              </summary>
              {rows.length === 0 ? (
                <p className="border-t border-line px-4 py-3 text-sm text-muted">None at this stage.</p>
              ) : (
                <ul className="divide-y divide-line border-t border-line">
                  {rows.map((inquiry) => (
                    <li key={inquiry.id} className="px-4 py-3">
                      <Link href={`/admin/leads/${inquiry.id}`} className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-2">
                        {inquiry.name}
                      </Link>
                      <p className="text-sm">{placeLabel(places, inquiry)}</p>
                      <p className="text-xs text-muted">
                        {INQUIRY_SOURCE_LABELS[inquiry.source]} · {formatManilaDateTime(inquiry.created_at)} ·{" "}
                        {inquiry.assigned_to ? `Assigned to ${staffName.get(inquiry.assigned_to) ?? "a staff member"}` : "Not assigned"}
                      </p>
                      {inquiry.status === "lost" && inquiry.lost_reason ? <p className="text-xs text-muted">Lost: {inquiry.lost_reason}</p> : null}
                    </li>
                  ))}
                </ul>
              )}
            </details>
          );
        })
      )}
    </div>
  );
}

export default function LeadsPage() {
  return (
    <>
      <PageHeading title="Leads" lead="Every inquiry, by stage: new, contacted, viewing, applied, won or lost." />
      <Suspense fallback={<Loading label="Loading inquiries…" />}>
        <Board />
      </Suspense>
    </>
  );
}
