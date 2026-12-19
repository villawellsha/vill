import Link from "next/link";
import { FieldsForm, type FormField } from "@/components/forms/fields-form";
import { PrivateFileField } from "@/components/forms/private-file-field";
import { Fold } from "@/components/inventory/crumbs";
import { Card } from "@/components/ui";
import { ASSET_CONDITIONS, ASSET_CONDITION_LABELS } from "@/lib/assets/constants";
import { formatManilaDateTime } from "@/lib/dates";
import { openTicketAction } from "@/lib/maintenance/actions";
import { TICKET_STATUS_LABELS, formatTicketNumber } from "@/lib/maintenance/constants";
import { createClient } from "@/lib/supabase/server";

type Option = { value: string; label: string };

const CONDITION_OPTIONS = ASSET_CONDITIONS.map((condition) => ({ value: condition, label: ASSET_CONDITION_LABELS[condition] }));

/** The form to open a ticket: for one known place, or with a list of places to choose from. */
export function NewTicketForm({ viewerId, place, places = [], assets = [], idPrefix }: { viewerId: string; place?: string; places?: readonly Option[]; assets?: readonly Option[]; idPrefix: string }) {
  const fields: FormField[] = [
    ...(place ? [] : ([{ name: "place", label: "Unit or bed", kind: "select", wide: true, emptyLabel: "Choose", options: places }] as FormField[])),
    { name: "title", label: "What is wrong", kind: "text", maxLength: 200, wide: true, hint: "A few words, for example: Kitchen tap is leaking." },
    { name: "description", label: "Details", kind: "textarea", maxLength: 2000, wide: true, optional: true },
    ...(assets.length > 0
      ? ([
          { name: "asset_id", label: "Item it is about", kind: "select", optional: true, emptyLabel: "No particular item", options: assets },
          { name: "asset_condition", label: "Condition of that item now", kind: "select", optional: true, emptyLabel: "Leave as it is", options: CONDITION_OPTIONS },
        ] as FormField[])
      : []),
  ];
  return (
    <FieldsForm action={openTicketAction} fields={fields} hidden={place ? { place } : {}} submitLabel="Open ticket" idPrefix={idPrefix} kind="secondary">
      <label className="flex items-start gap-3 text-sm">
        <input type="checkbox" name="blocking" className="mt-0.5 size-5 shrink-0" />
        <span>Blocking: nobody can move in until this is fixed. A vacant place is set to Maintenance and is not offered for rent while the ticket is open.</span>
      </label>
      <PrivateFileField name="new_photo" ownerId={viewerId} folder="tickets" label="Photo (optional)" hint="A JPG, PNG or WebP picture under 8 MB. It is kept private." id={`${idPrefix}-photo`} />
    </FieldsForm>
  );
}

/** Tickets of one unit or bed, on its Inventory page, with the form to open one. */
export async function PlaceTicketsCard({ place, viewerId }: { place: { kind: "unit" | "bed"; id: string }; viewerId: string }) {
  const supabase = await createClient();
  const column = place.kind === "unit" ? "unit_id" : "bed_id";
  const [{ data: tickets, error }, { data: assets }] = await Promise.all([
    supabase.from("maintenance_tickets").select("id, number, title, status, is_blocking, created_at").eq(column, place.id).order("created_at", { ascending: false }).limit(30),
    supabase.from("assets").select("id, name").eq(column, place.id).eq("active", true).order("name"),
  ]);
  return (
    <Card className="space-y-4">
      <h2 className="text-lg font-medium">Maintenance</h2>
      {error ? (
        <p className="text-sm text-danger" role="alert">
          The tickets could not be loaded. Reload the page to try again.
        </p>
      ) : !tickets || tickets.length === 0 ? (
        <p className="text-sm text-muted">No ticket on this place yet.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line text-sm">
          {tickets.map((ticket) => (
            <li key={ticket.id} className="px-4 py-2">
              <Link href={`/admin/maintenance/${ticket.id}`} className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-2">
                {formatTicketNumber(ticket.number)} · {ticket.title}
              </Link>
              <p className="text-muted">
                {TICKET_STATUS_LABELS[ticket.status]}
                {ticket.is_blocking ? " · Blocking" : ""} · {formatManilaDateTime(ticket.created_at)}
              </p>
            </li>
          ))}
        </ul>
      )}
      <Fold title="Open a ticket">
        <NewTicketForm viewerId={viewerId} place={`${place.kind}:${place.id}`} assets={(assets ?? []).map((asset) => ({ value: asset.id, label: asset.name }))} idPrefix="place-ticket" />
      </Fold>
    </Card>
  );
}
