import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, FormMessage, SelectField, SubmitButton, TextareaField } from "@/components/admin/form";
import { EmptyState, InquiryBadge, PageHeader, TextLink } from "@/components/admin/ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label, Select } from "@/components/ui/input";
import { listInquiries } from "@/lib/repo/inquiries";
import { fmtDate, fmtDateTime } from "@/lib/time";
import { INQUIRY_STATUSES, INQUIRY_TYPES, occasionLabel, type Inquiry } from "@/lib/types";
import { inquiryFilterSchema } from "@/lib/validation-admin";
import { updateInquiryAction } from "../actions";

export const metadata: Metadata = { title: "Inquiries" };

const TYPE_LABEL = { message: "Message", consultation: "Consultation", quote: "Quote request" } as const;

function convertHref(i: Inquiry): string {
  const q = new URLSearchParams({ inquiry: String(i.id), name: i.name, mobile: i.mobile });
  if (i.email) q.set("email", i.email);
  if (i.occasion) q.set("occasion", i.occasion);
  if (i.pax) q.set("pax", String(i.pax));
  if (i.preferred_date) q.set("date", i.preferred_date.slice(0, 10));
  const notes = [i.message, i.budget ? `Budget: ${i.budget}` : ""].filter(Boolean).join("\n");
  if (notes) q.set("requests", notes.slice(0, 900));
  return `/admin/bookings/new?${q}`;
}

export default async function InquiriesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" && sp[k] !== "" ? (sp[k] as string) : undefined);
  const f = inquiryFilterSchema.parse({ type: one("type"), status: one("status") });
  const filtered = Boolean(f.type || f.status);
  const inquiries = await listInquiries(f);

  return (
    <>
      <PageHeader
        title="Inquiries"
        description="Every message, consultation request and quote request from the website lands here."
      />

      <form method="get" className="mb-6 flex flex-wrap items-end gap-3 rounded-lg border bg-card p-4" role="search" aria-label="Filter inquiries">
        <div className="min-w-36 flex-1 space-y-1.5 sm:flex-none">
          <Label htmlFor="type">Type</Label>
          <Select id="type" name="type" defaultValue={f.type ?? ""}>
            <option value="">Any</option>
            {INQUIRY_TYPES.map((t) => (
              <option key={t} value={t}>
                {TYPE_LABEL[t]}
              </option>
            ))}
          </Select>
        </div>
        <div className="min-w-36 flex-1 space-y-1.5 sm:flex-none">
          <Label htmlFor="status">Status</Label>
          <Select id="status" name="status" defaultValue={f.status ?? ""}>
            <option value="">Any</option>
            {INQUIRY_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        </div>
        <Button type="submit" variant="outline">
          Apply
        </Button>
        {filtered ? (
          <Button asChild variant="ghost">
            <Link href="/admin/inquiries">Clear</Link>
          </Button>
        ) : null}
      </form>

      {inquiries.length === 0 ? (
        filtered ? (
          <EmptyState title="No inquiries match these filters.">
            <TextLink href="/admin/inquiries">Clear filters</TextLink>
          </EmptyState>
        ) : (
          <EmptyState title="No inquiries yet.">
            <span>Messages sent from the website&apos;s contact, consultation and quote forms appear here.</span>
          </EmptyState>
        )
      ) : (
        <ul className="space-y-4">
          {inquiries.map((i) => (
            <li key={i.id} className="rounded-lg border bg-card p-4 md:p-5" data-inquiry={i.id}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-sans text-lg font-semibold">{i.name}</h2>
                  <p className="text-sm text-muted-foreground">
                    {fmtDateTime(i.created_at)} ·{" "}
                    <a href={`tel:${i.mobile}`} className="text-accent underline underline-offset-4">
                      {i.mobile}
                    </a>
                    {i.email ? (
                      <>
                        {" · "}
                        <a href={`mailto:${i.email}`} className="text-accent underline underline-offset-4">
                          {i.email}
                        </a>
                      </>
                    ) : null}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="outline">{TYPE_LABEL[i.type]}</Badge>
                  <InquiryBadge status={i.status} />
                </div>
              </div>

              <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-sm">
                {i.occasion ? (
                  <div>
                    <dt className="inline text-muted-foreground">Occasion: </dt>
                    <dd className="inline">{occasionLabel(i.occasion)}</dd>
                  </div>
                ) : null}
                {i.preferred_date ? (
                  <div>
                    <dt className="inline text-muted-foreground">Preferred date: </dt>
                    <dd className="inline">{fmtDate(i.preferred_date)}</dd>
                  </div>
                ) : null}
                {i.pax ? (
                  <div>
                    <dt className="inline text-muted-foreground">Guests: </dt>
                    <dd className="inline">{i.pax}</dd>
                  </div>
                ) : null}
                {i.budget ? (
                  <div>
                    <dt className="inline text-muted-foreground">Budget: </dt>
                    <dd className="inline">{i.budget}</dd>
                  </div>
                ) : null}
              </dl>
              <p className="mt-3 whitespace-pre-line">{i.message || <span className="text-muted-foreground">No message.</span>}</p>

              <ActionForm action={updateInquiryAction} hidden={{ id: i.id }} className="mt-4 grid gap-3 border-t pt-4 sm:grid-cols-[12rem_1fr]">
                <SelectField
                  id={`status-${i.id}`}
                  name="status"
                  label="Status"
                  defaultValue={i.status}
                  options={INQUIRY_STATUSES.map((s) => ({ value: s, label: s }))}
                />
                <TextareaField id={`notes-${i.id}`} name="notes" label="Internal notes" optional defaultValue={i.notes} rows={2} className="[&_textarea]:min-h-11" />
                <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
                  <SubmitButton variant="outline">Save</SubmitButton>
                  <Button asChild variant={i.type === "quote" ? "accent" : "ghost"}>
                    <Link href={convertHref(i)}>Convert to booking</Link>
                  </Button>
                  <FormMessage className="py-2" />
                </div>
              </ActionForm>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
