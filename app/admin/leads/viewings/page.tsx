import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { FieldsForm, type FormField } from "@/components/forms/fields-form";
import { Crumbs, Fold } from "@/components/inventory/crumbs";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDay, manilaDate } from "@/lib/dates";
import { createSlotAction, deleteSlotAction, setViewingStatusAction } from "@/lib/leads/actions";
import { VIEWING_STATUS_LABELS } from "@/lib/leads/constants";
import { listOfficeStaff } from "@/lib/leads/queries";
import { groupByManilaDay, slotClock } from "@/lib/leads/slots";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Viewing calendar" };

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

async function Calendar() {
  await requireAccess("/admin/leads");
  const supabase = await createClient();
  const now = new Date();
  const [{ data: slots, error }, { data: properties }, staff] = await Promise.all([
    supabase
      .from("viewing_slots")
      .select("id, property_id, starts_at, ends_at, capacity, staff_id")
      .gt("ends_at", new Date(now.getTime() - WEEK_MS).toISOString())
      .order("starts_at")
      .limit(300),
    supabase.from("properties").select("id, name").order("name"),
    listOfficeStaff(supabase),
  ]);
  if (error || !slots) return <Notice tone="error">The viewing times could not be loaded. Reload the page to try again.</Notice>;

  const slotIds = slots.map((slot) => slot.id);
  const { data: viewings } =
    slotIds.length > 0
      ? await supabase.from("viewings").select("id, slot_id, inquiry_id, status").in("slot_id", slotIds)
      : { data: [] as { id: string; slot_id: string; inquiry_id: string; status: "booked" | "done" | "no_show" | "cancelled" }[] };
  const inquiryIds = [...new Set((viewings ?? []).map((viewing) => viewing.inquiry_id))];
  const { data: people } =
    inquiryIds.length > 0 ? await supabase.from("inquiries").select("id, name").in("id", inquiryIds) : { data: [] as { id: string; name: string }[] };
  const personName = new Map((people ?? []).map((person) => [person.id, person.name]));
  const propertyName = new Map((properties ?? []).map((property) => [property.id, property.name]));
  const staffName = new Map(staff.map((person) => [person.id, person.label]));

  const fields: FormField[] = [
    { name: "property_id", label: "Property", kind: "select", emptyLabel: "Choose a property", options: (properties ?? []).map((property) => ({ value: property.id, label: property.name })), wide: true },
    { name: "date", label: "Date", kind: "date", min: manilaDate(now) },
    { name: "capacity", label: "How many people can come", kind: "number" },
    { name: "start", label: "From (Manila time)", kind: "time" },
    { name: "end", label: "To", kind: "time" },
    { name: "staff_id", label: "Shown by", kind: "select", emptyLabel: "Not decided", options: staff.map((person) => ({ value: person.id, label: person.label })), optional: true },
  ];

  const nowIso = now.toISOString();
  const upcoming = groupByManilaDay(slots.filter((slot) => slot.ends_at > nowIso));
  const earlier = slots.filter((slot) => slot.ends_at <= nowIso);

  const renderSlot = (slot: (typeof slots)[number]) => {
    const booked = (viewings ?? []).filter((viewing) => viewing.slot_id === slot.id);
    const live = booked.filter((viewing) => viewing.status === "booked").length;
    return (
      <li key={slot.id}>
        <Card className="space-y-2">
          <p className="font-medium">{slotClock(slot.starts_at, slot.ends_at)}</p>
          <p className="text-sm">{propertyName.get(slot.property_id) ?? "A property"}</p>
          <p className="text-xs text-muted">
            {live} of {slot.capacity} booked · {slot.staff_id ? `Shown by ${staffName.get(slot.staff_id) ?? "a staff member"}` : "Nobody named to show it yet"}
          </p>
          {booked.length > 0 ? (
            <ul className="divide-y divide-line border-t border-line">
              {booked.map((viewing) => (
                <li key={viewing.id} className="space-y-1 py-2">
                  <p className="text-sm">
                    <Link href={`/admin/leads/${viewing.inquiry_id}`} className="font-medium text-brand underline underline-offset-2">
                      {personName.get(viewing.inquiry_id) ?? "A person"}
                    </Link>{" "}
                    <span className="text-muted">· {VIEWING_STATUS_LABELS[viewing.status]}</span>
                  </p>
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
                </li>
              ))}
            </ul>
          ) : (
            <ActionButton action={deleteSlotAction} hidden={{ id: slot.id }} confirm="Remove this viewing time?">
              Remove this time
            </ActionButton>
          )}
        </Card>
      </li>
    );
  };

  return (
    <div className="space-y-6">
      <Crumbs trail={[{ href: "/admin/leads", label: "Leads" }]} />
      <Fold title="Add a viewing time" open={upcoming.length === 0}>
        {(properties ?? []).length === 0 ? (
          <Notice>Add a property in Inventory first.</Notice>
        ) : (
          <FieldsForm action={createSlotAction} fields={fields} values={{ capacity: "1" }} submitLabel="Add viewing time" idPrefix="slot" />
        )}
      </Fold>

      {upcoming.length === 0 ? (
        <EmptyState title="No viewing times coming up">Visitors can book a viewing from a listing page once a time is added here.</EmptyState>
      ) : (
        upcoming.map((group) => (
          <section key={group.day} className="space-y-3">
            <h2 className="text-lg font-medium">{formatManilaDay(group.day)}</h2>
            <ul className="space-y-3">{group.slots.map(renderSlot)}</ul>
          </section>
        ))
      )}

      {earlier.length > 0 ? (
        <Fold title={`Earlier this week (${earlier.length})`}>
          <ul className="space-y-3">
            {earlier.map((slot) => (
              <li key={slot.id} className="list-none">
                <p className="mb-1 text-sm text-muted">{formatManilaDay(manilaDate(new Date(slot.starts_at)))}</p>
                <ul>{renderSlot(slot)}</ul>
              </li>
            ))}
          </ul>
        </Fold>
      ) : null}
    </div>
  );
}

export default function ViewingsPage() {
  return (
    <>
      <PageHeading title="Viewing calendar" lead="When each property can be seen, who is coming, and what happened." />
      <Suspense fallback={<Loading label="Loading viewing times…" />}>
        <Calendar />
      </Suspense>
    </>
  );
}
