import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { linkButton, PageTitle, primaryLink } from "@/components/admin-ui";
import { StaffNameField } from "@/components/staff-name";
import { Badge, type Tone } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Field, Select, Textarea } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/table";
import { requireAccess } from "@/lib/auth";
import { formatDate, formatStamp } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { ENQUIRY_STATUS_LABEL, ENQUIRY_STATUSES, listEnquiries } from "@/lib/enquiries";
import { suite } from "@/lib/suite-app";
import { readStaffNames } from "@/lib/suite-reads";
import type { EnquiryStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import { saveEnquiryAction } from "./actions";

export const metadata = { title: "Enquiries" };

const TONE: Record<EnquiryStatus, Tone> = { new: "amber", replied: "grey", booked: "green", closed: "outline" };

/** SPEC-07 section 6.1: what visitors sent through the website's contact form. */
export default async function EnquiriesPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const user = await requireAccess("manage");
  const params = await searchParams;
  const status = ENQUIRY_STATUSES.includes(params.status as EnquiryStatus) ? (params.status as EnquiryStatus) : "";
  const db = await getDb();
  const enquiries = await listEnquiries(db, { status });
  const staff = enquiries.length > 0 ? await readStaffNames(suite) : [];

  return (
    <>
      <PageTitle title="Enquiries">
        <nav aria-label="Filter by status" className="flex flex-wrap gap-1.5">
          <Link href="/admin/enquiries" className={cn(linkButton, !status && "border-primary text-primary")} aria-current={!status ? "page" : undefined}>All</Link>
          {ENQUIRY_STATUSES.map((s) => (
            <Link key={s} href={`/admin/enquiries?status=${s}`} className={cn(linkButton, status === s && "border-primary text-primary")} aria-current={status === s ? "page" : undefined}>{ENQUIRY_STATUS_LABEL[s]}</Link>
          ))}
        </nav>
      </PageTitle>
      <p className="mb-4 text-xs text-muted-foreground">Sent from the website&apos;s contact form. Reply by phone or text, keep a note here, and start a booking when the guest is ready.</p>

      {enquiries.length === 0 ? (
        <Card className="border-dashed">
          <EmptyState title={status ? `No ${ENQUIRY_STATUS_LABEL[status].toLowerCase()} enquiries` : "No enquiries yet"}>
            {status ? <Link href="/admin/enquiries" className="text-primary underline underline-offset-4">Show all enquiries</Link> : "When a visitor sends the contact form on the website, it appears here."}
          </EmptyState>
        </Card>
      ) : (
        <ul className="space-y-4">
          {enquiries.map((e) => {
            const start = new URLSearchParams({ enquiry: String(e.id) });
            if (e.preferred_date) start.set("date", e.preferred_date);
            return (
              <li key={e.id}>
                <Card className="p-4" data-testid="enquiry">
                  <div className="grid gap-4 lg:grid-cols-[1.3fr_1fr] [&>*]:min-w-0">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="text-base font-semibold">{e.name}</h2>
                        <Badge tone={TONE[e.status]}>{ENQUIRY_STATUS_LABEL[e.status]}</Badge>
                      </div>
                      <p className="mt-1 text-sm">
                        <a className="tabular text-primary underline underline-offset-4" href={`tel:${e.mobile.replace(/[^0-9+]/g, "")}`}>{e.mobile}</a>
                      </p>
                      <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-3">
                        <div><dt className="text-xs text-muted-foreground">Occasion</dt><dd className="font-medium">{e.occasion || "Not given"}</dd></div>
                        <div><dt className="text-xs text-muted-foreground">Preferred date</dt><dd className="font-medium">{e.preferred_date ? formatDate(e.preferred_date) : "Not given"}</dd></div>
                        <div><dt className="text-xs text-muted-foreground">Guests</dt><dd className="font-medium">{e.guests ?? "Not given"}</dd></div>
                      </dl>
                      {e.message && <p className="mt-3 whitespace-pre-wrap break-words rounded-md bg-muted px-3 py-2 text-sm">{e.message}</p>}
                      <p className="mt-3 text-xs text-muted-foreground">
                        Received {formatStamp(e.created_at)} · From the website{e.handled_by ? ` · Last handled by ${e.handled_by}` : ""}
                      </p>
                      <div className="mt-3">
                        {e.booking_id ? (
                          <p className="text-sm">Booked as <Link href={`/admin/bookings/${e.booking_id}`} className="font-semibold text-primary underline underline-offset-4">{e.booking_code}</Link></p>
                        ) : (
                          <Link href={`/admin/bookings/new?${start.toString()}`} className={primaryLink}>Start a booking</Link>
                        )}
                      </div>
                    </div>
                    <ActionForm action={saveEnquiryAction} className="grid content-start gap-3 sm:grid-cols-2">
                      <input type="hidden" name="enquiryId" value={e.id} />
                      <Field label="Status" htmlFor={`status-${e.id}`}>
                        <Select id={`status-${e.id}`} name="status" defaultValue={e.status} className="h-10">
                          {ENQUIRY_STATUSES.map((s) => (<option key={s} value={s}>{ENQUIRY_STATUS_LABEL[s]}</option>))}
                        </Select>
                      </Field>
                      <StaffNameField id={`by-${e.id}`} name="handledBy" label="Handled by" names={staff} defaultValue={user.via === "suite" ? user.name : ""} hint="" compact />
                      <Field label="Notes" htmlFor={`notes-${e.id}`} className="sm:col-span-2">
                        <Textarea id={`notes-${e.id}`} name="notes" defaultValue={e.notes ?? ""} maxLength={2000} className="min-h-20" placeholder="Only staff see these." />
                      </Field>
                      <div className="sm:col-span-2"><SubmitButton variant="outline" size="sm">Save</SubmitButton></div>
                    </ActionForm>
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}
