import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { PhotoLinks, photoLinks } from "@/components/checklists/checklist-parts";
import { ActionButton } from "@/components/forms/action-button";
import { FieldsForm, type FormField } from "@/components/forms/fields-form";
import { PrivateFileField } from "@/components/forms/private-file-field";
import { Crumbs, Facts, Fold } from "@/components/inventory/crumbs";
import { Card, Loading, Notice, PageHeading } from "@/components/ui";
import { ASSET_CONDITIONS, ASSET_CONDITION_LABELS } from "@/lib/assets/constants";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDateTime } from "@/lib/dates";
import { isUuid } from "@/lib/inventory/ids";
import { addTicketPhotoAction, cancelTicketAction, resolveTicketAction, setTicketBlockingAction, setTicketCostAction, startTicketAction } from "@/lib/maintenance/actions";
import { TICKET_STATUS_LABELS, formatTicketNumber, ticketIsOpen } from "@/lib/maintenance/constants";
import { centavosToInput, formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Ticket" };

const TICKET_COLUMNS =
  "id, number, property_id, unit_id, bed_id, asset_id, lease_id, reported_by, title, description, status, is_blocking, resolution_note, photos, started_at, started_by, closed_at, closed_by, created_at, updated_at";

async function Ticket({ params }: Pick<PageProps<"/admin/maintenance/[id]">, "params">) {
  const { id } = await params;
  const viewer = await requireAccess("/admin/maintenance");
  if (!isUuid(id)) notFound();
  const isOffice = viewer.role === "staff" || viewer.role === "admin";
  const supabase = await createClient();
  // Row Level Security decides: a caretaker of another property gets no row, and so "not found".
  // The cost is not a column anyone can read from the table: office staff get it from ticket_costs().
  const { data: row } = await supabase.from("maintenance_tickets").select(TICKET_COLUMNS).eq("id", id).maybeSingle();
  if (!row) notFound();
  const { data: costs } = isOffice ? await supabase.rpc("ticket_costs", { p_ticket_ids: [id] }) : { data: null };
  const ticket = { ...row, cost_centavos: costs?.[0]?.cost_centavos ?? null };
  const [{ data: unit }, { data: bed }, { data: asset }, links] = await Promise.all([
    ticket.unit_id ? supabase.from("units").select("id, code, name, status").eq("id", ticket.unit_id).maybeSingle() : Promise.resolve({ data: null }),
    ticket.bed_id ? supabase.from("beds").select("id, code, label, status").eq("id", ticket.bed_id).maybeSingle() : Promise.resolve({ data: null }),
    ticket.asset_id ? supabase.from("assets").select("id, name, condition").eq("id", ticket.asset_id).maybeSingle() : Promise.resolve({ data: null }),
    photoLinks(supabase, [ticket]),
  ]);
  const open = ticketIsOpen(ticket.status);
  const resolveFields: FormField[] = [
    { name: "note", label: "What was done", kind: "textarea", maxLength: 2000, wide: true, optional: true },
    ...(isOffice ? ([{ name: "cost", label: "Cost (₱)", kind: "money", optional: true, hint: "Leave empty when there is none, or when the bill has not come yet. It can be added later." }] as FormField[]) : []),
    ...(asset
      ? ([
          {
            name: "asset_condition",
            label: `Condition of ${asset.name} now`,
            kind: "select",
            optional: true,
            emptyLabel: `Leave as it is (${ASSET_CONDITION_LABELS[asset.condition]})`,
            options: ASSET_CONDITIONS.map((condition) => ({ value: condition, label: ASSET_CONDITION_LABELS[condition] })),
          },
        ] as FormField[])
      : []),
  ];

  return (
    <div className="space-y-6">
      <Crumbs trail={[{ href: "/admin/maintenance", label: "Maintenance" }]} />
      <PageHeading title={`${formatTicketNumber(ticket.number)} · ${ticket.title}`} lead={`${TICKET_STATUS_LABELS[ticket.status]}${ticket.is_blocking && open ? " · Blocking" : ""}`} />

      <Card className="space-y-3">
        <Facts
          rows={[
            [
              "Place",
              unit ? (
                <Link href={`/admin/inventory/units/${unit.id}`} className="text-brand underline underline-offset-2">
                  {unit.code} · {unit.name}
                </Link>
              ) : bed ? (
                <Link href={`/admin/inventory/beds/${bed.id}`} className="text-brand underline underline-offset-2">
                  Bed {bed.code} · {bed.label}
                </Link>
              ) : (
                "A place no longer in the inventory"
              ),
            ],
            ...(asset ? ([["Item", `${asset.name} (${ASSET_CONDITION_LABELS[asset.condition]})`]] as [string, string][]) : []),
            ["Reported", `${formatManilaDateTime(ticket.created_at)}${ticket.lease_id ? " by the tenant" : ""}`],
            ["Details", ticket.description || "None given"],
            ...(ticket.started_at ? ([["Work started", formatManilaDateTime(ticket.started_at)]] as [string, string][]) : []),
            ...(ticket.closed_at ? ([[ticket.status === "cancelled" ? "Cancelled" : "Resolved", formatManilaDateTime(ticket.closed_at)]] as [string, string][]) : []),
            ...(ticket.resolution_note ? ([[ticket.status === "cancelled" ? "Reason" : "What was done", ticket.resolution_note]] as [string, string][]) : []),
            ...(isOffice ? ([["Cost", ticket.cost_centavos === null ? "Not entered" : formatPesos(ticket.cost_centavos)]] as [string, string][]) : []),
          ]}
        />
        <PhotoLinks photos={ticket.photos} links={links} />
      </Card>

      {open ? (
        <>
          <Card className="space-y-3">
            <h2 className="text-lg font-medium">Blocking</h2>
            <p className="text-sm">
              {ticket.is_blocking
                ? "This ticket is blocking: while it is open, a vacant place stays under Maintenance and is not offered for rent. A place that is occupied or reserved keeps its status, and goes to Maintenance when it is freed."
                : "This ticket is not blocking: the place can be rented while it is open."}
            </p>
            <ActionButton action={setTicketBlockingAction} hidden={{ id: ticket.id, blocking: ticket.is_blocking ? "no" : "yes" }}>
              {ticket.is_blocking ? "Mark as not blocking" : "Mark as blocking"}
            </ActionButton>
          </Card>

          <Card className="space-y-4">
            <h2 className="text-lg font-medium">Work</h2>
            {ticket.status === "open" ? (
              <ActionButton action={startTicketAction} hidden={{ id: ticket.id }}>
                Mark as being worked on
              </ActionButton>
            ) : null}
            <Fold title="Add a photo">
              <FieldsForm action={addTicketPhotoAction} fields={[]} hidden={{ id: ticket.id }} submitLabel="Add photo" idPrefix="ticket-photo" kind="secondary">
                <PrivateFileField name="new_photo" ownerId={viewer.id} folder="tickets" label="Photo" hint="A JPG, PNG or WebP picture under 8 MB. Up to 10 photos on a ticket." id="ticket-photo-file" />
              </FieldsForm>
            </Fold>
            <Fold title="Resolve the ticket" open>
              <FieldsForm action={resolveTicketAction} fields={resolveFields} hidden={{ id: ticket.id }} submitLabel="Resolve" idPrefix="resolve" />
              {isOffice ? null : <p className="mt-2 text-xs text-muted">The office enters the cost.</p>}
            </Fold>
            <Fold title="Cancel the ticket">
              <FieldsForm
                action={cancelTicketAction}
                fields={[{ name: "reason", label: "Reason", kind: "text", maxLength: 2000, wide: true }]}
                hidden={{ id: ticket.id }}
                submitLabel="Cancel ticket"
                idPrefix="cancel-ticket"
                kind="secondary"
              />
            </Fold>
          </Card>
        </>
      ) : (
        <Notice>This ticket is closed. For more work on the same thing, open a new ticket.</Notice>
      )}

      {isOffice && ticket.status !== "cancelled" ? (
        <Card className="space-y-3">
          <h2 className="text-lg font-medium">Cost</h2>
          <p className="text-sm">The cost of a resolved ticket becomes one repairs expense. Changing the cost here changes that expense; a second one is never made.</p>
          <FieldsForm
            action={setTicketCostAction}
            fields={[{ name: "cost", label: "Cost (₱)", kind: "money", hint: "0 for none." }]}
            values={{ cost: ticket.cost_centavos === null ? "" : centavosToInput(ticket.cost_centavos) }}
            hidden={{ id: ticket.id }}
            submitLabel="Save cost"
            idPrefix="ticket-cost"
            kind="secondary"
          />
        </Card>
      ) : null}
    </div>
  );
}

export default function TicketPage({ params }: PageProps<"/admin/maintenance/[id]">) {
  return (
    <Suspense fallback={<Loading label="Loading the ticket…" />}>
      <Ticket params={params} />
    </Suspense>
  );
}
