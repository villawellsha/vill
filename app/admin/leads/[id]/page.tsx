import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { FieldsForm } from "@/components/forms/fields-form";
import { Crumbs, Facts } from "@/components/inventory/crumbs";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDateTime, formatManilaDay, manilaDate } from "@/lib/dates";
import { isUuid } from "@/lib/inventory/ids";
import { addViewingAction, setInquiryStatusAction, setViewingStatusAction, updateInquiryAction } from "@/lib/leads/actions";
import { INQUIRY_SOURCE_LABELS, INQUIRY_STATUS_LABELS, VIEWING_STATUS_LABELS, nextInquiryStatuses } from "@/lib/leads/constants";
import { listOfficeStaff, listPlaces, placeLabel } from "@/lib/leads/queries";
import { slotClock } from "@/lib/leads/slots";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Inquiry" };

async function Inquiry({ params }: Pick<PageProps<"/admin/leads/[id]">, "params">) {
  const { id } = await params;
  await requireAccess("/admin/leads");
  if (!isUuid(id)) notFound();
  const supabase = await createClient();
  const { data: inquiry } = await supabase.from("inquiries").select("*").eq("id", id).maybeSingle();
  if (!inquiry) notFound();

  const [places, staff, { data: viewings }] = await Promise.all([
    listPlaces(supabase),
    listOfficeStaff(supabase),
    supabase.from("viewings").select("id, slot_id, status, note, created_at").eq("inquiry_id", id).order("created_at", { ascending: false }),
  ]);
  const place = places.find((candidate) => (inquiry.bed_id ? candidate.bedId === inquiry.bed_id : candidate.unitId !== null && candidate.unitId === inquiry.unit_id));
  const slotIds = (viewings ?? []).map((viewing) => viewing.slot_id);
  const now = new Date().toISOString();
  const [{ data: bookedSlots }, { data: openSlots }] = await Promise.all([
    slotIds.length > 0
      ? supabase.from("viewing_slots").select("id, starts_at, ends_at").in("id", slotIds)
      : Promise.resolve({ data: [] as { id: string; starts_at: string; ends_at: string }[] }),
    place
      ? supabase.from("viewing_slots").select("id, starts_at, ends_at, capacity").eq("property_id", place.propertyId).gt("ends_at", now).order("starts_at").limit(60)
      : supabase.from("viewing_slots").select("id, starts_at, ends_at, capacity").gt("ends_at", now).order("starts_at").limit(60),
  ]);
  const slotById = new Map((bookedSlots ?? []).map((slot) => [slot.id, slot]));
  const next = nextInquiryStatuses(inquiry.status);
  const closed = inquiry.status === "won" || inquiry.status === "lost";

  return (
    <div className="space-y-6">
      <Crumbs trail={[{ href: "/admin/leads", label: "Leads" }]} />
      <PageHeading title={inquiry.name} lead={`${INQUIRY_STATUS_LABELS[inquiry.status]} · ${INQUIRY_SOURCE_LABELS[inquiry.source]} · ${formatManilaDateTime(inquiry.created_at)}`} />

      <Card>
        <Facts
          rows={[
            ["Mobile", inquiry.mobile],
            ["Email", inquiry.email],
            ["Asked about", placeLabel(places, inquiry)],
            ["Message", inquiry.message],
            ["Has a login", inquiry.profile_id ? "Yes: messages from this site reach them in the app." : "No: reach them by phone or email."],
            ...(inquiry.status === "lost" ? ([["Why it was lost", inquiry.lost_reason]] as [string, string][]) : []),
          ]}
        />
      </Card>

      <Card className="space-y-3">
        <h2 className="text-lg font-medium">Stage</h2>
        {next.length === 0 ? (
          <Notice>This inquiry was won: it became a lease. Its stage no longer changes.</Notice>
        ) : (
          <FieldsForm
            action={setInquiryStatusAction}
            fields={[
              { name: "status", label: "Move to", kind: "select", options: next.map((status) => ({ value: status, label: INQUIRY_STATUS_LABELS[status] })) },
              { name: "lost_reason", label: "Reason, when marking it lost", kind: "text", maxLength: 500, optional: true },
            ]}
            values={{ status: next[0] }}
            hidden={{ id: inquiry.id }}
            submitLabel="Change stage"
            idPrefix="stage"
            kind="secondary"
          />
        )}
        <p className="text-xs text-muted">An inquiry only moves forward. It becomes Won by itself when the person&apos;s lease is activated.</p>
      </Card>

      <Card className="space-y-3">
        <h2 className="text-lg font-medium">Who handles it</h2>
        <FieldsForm
          action={updateInquiryAction}
          fields={[
            { name: "assigned_to", label: "Assigned to", kind: "select", emptyLabel: "Nobody yet", options: staff.map((person) => ({ value: person.id, label: person.label })), optional: true },
            { name: "notes", label: "Notes for staff", kind: "textarea", maxLength: 2000, wide: true, optional: true },
          ]}
          values={{ assigned_to: inquiry.assigned_to ?? "", notes: inquiry.notes }}
          hidden={{ id: inquiry.id }}
          submitLabel="Save"
          idPrefix="handle"
          kind="secondary"
        />
      </Card>

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Viewings</h2>
        {!viewings || viewings.length === 0 ? (
          <EmptyState title="No viewing booked">Book one below when the person wants to see the place.</EmptyState>
        ) : (
          <ul className="space-y-3">
            {viewings.map((viewing) => {
              const slot = slotById.get(viewing.slot_id);
              return (
                <li key={viewing.id}>
                  <Card className="space-y-2">
                    <p className="font-medium">
                      {slot ? `${formatManilaDay(manilaDate(new Date(slot.starts_at)))}, ${slotClock(slot.starts_at, slot.ends_at)}` : "A viewing time"}
                    </p>
                    <p className="text-sm text-muted">{VIEWING_STATUS_LABELS[viewing.status]}</p>
                    {viewing.status === "booked" ? (
                      <div className="flex flex-wrap gap-2">
                        <ActionButton action={setViewingStatusAction} hidden={{ id: viewing.id, status: "done" }}>
                          Came
                        </ActionButton>
                        <ActionButton action={setViewingStatusAction} hidden={{ id: viewing.id, status: "no_show" }}>
                          Did not come
                        </ActionButton>
                        <ActionButton action={setViewingStatusAction} hidden={{ id: viewing.id, status: "cancelled" }} confirm="Cancel this viewing?">
                          Cancel
                        </ActionButton>
                      </div>
                    ) : null}
                  </Card>
                </li>
              );
            })}
          </ul>
        )}
        {closed ? null : !openSlots || openSlots.length === 0 ? (
          <Notice>No viewing times are open{place ? " for this property" : ""}. Add one in the viewing calendar first.</Notice>
        ) : (
          <Card>
            <FieldsForm
              action={addViewingAction}
              fields={[
                {
                  name: "slot_id",
                  label: "Book a viewing time (Manila time)",
                  kind: "select",
                  wide: true,
                  emptyLabel: "Choose a time",
                  options: openSlots.map((slot) => ({
                    value: slot.id,
                    label: `${formatManilaDay(manilaDate(new Date(slot.starts_at)))}, ${slotClock(slot.starts_at, slot.ends_at)}`,
                  })),
                },
              ]}
              hidden={{ inquiry_id: inquiry.id }}
              submitLabel="Book viewing"
              pendingLabel="Booking…"
              idPrefix="book"
              kind="secondary"
            />
          </Card>
        )}
      </section>
    </div>
  );
}

export default function InquiryPage({ params }: PageProps<"/admin/leads/[id]">) {
  return (
    <Suspense fallback={<Loading label="Loading the inquiry…" />}>
      <Inquiry params={params} />
    </Suspense>
  );
}
