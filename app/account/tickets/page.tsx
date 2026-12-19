import type { Metadata } from "next";
import { Suspense } from "react";
import { PhotoLinks, photoLinks } from "@/components/checklists/checklist-parts";
import { ActionButton } from "@/components/forms/action-button";
import { FieldsForm } from "@/components/forms/fields-form";
import { PrivateFileField } from "@/components/forms/private-file-field";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { placeTitles } from "@/lib/bookings/queries";
import { formatManilaDateTime } from "@/lib/dates";
import { cancelMyTicketAction, openMyTicketAction } from "@/lib/maintenance/actions";
import { TICKET_STATUS_LABELS, formatTicketNumber } from "@/lib/maintenance/constants";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Maintenance tickets" };

async function MyTickets() {
  const viewer = await requireAccess("/account/tickets");
  const supabase = await createClient();
  // Only this person's own leases, also for someone whose role could read everyone's.
  const { data: tenantId } = await supabase.rpc("my_tenant_id");
  const { data: leases } = tenantId ? await supabase.from("leases").select("id, unit_id, bed_id").eq("tenant_id", tenantId).eq("status", "active") : { data: [] };
  const { data: tickets, error } = await supabase.rpc("my_tickets");
  const [title, links] = await Promise.all([placeTitles(supabase, leases ?? []), photoLinks(supabase, tickets ?? [])]);

  return (
    <div className="space-y-6">
      {(leases ?? []).length === 0 ? (
        <Notice>You can report a problem here once you have an active lease.</Notice>
      ) : (
        <Card className="space-y-3">
          <h2 className="text-lg font-medium">Report a problem</h2>
          <p className="text-sm">For something that needs fixing in your place. If it is an emergency, call the office as well.</p>
          <FieldsForm
            action={openMyTicketAction}
            fields={[
              { name: "lease_id", label: "Place", kind: "select", wide: true, options: (leases ?? []).map((lease) => ({ value: lease.id, label: title(lease) })) },
              { name: "title", label: "What is wrong", kind: "text", maxLength: 200, wide: true, hint: "A few words, for example: Kitchen tap is leaking." },
              { name: "description", label: "Details", kind: "textarea", maxLength: 2000, wide: true, optional: true },
            ]}
            values={{ lease_id: leases?.[0]?.id ?? "" }}
            submitLabel="Send"
            pendingLabel="Sending…"
            idPrefix="my-ticket"
          >
            <PrivateFileField name="new_photo" ownerId={viewer.id} folder="tickets" label="Photo (optional)" hint="A JPG, PNG or WebP picture under 8 MB. Only you and our staff can open it." id="my-ticket-photo" />
          </FieldsForm>
        </Card>
      )}

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Your tickets</h2>
        {error || !tickets ? (
          <Notice tone="error">Your tickets could not be loaded. Reload the page to try again.</Notice>
        ) : tickets.length === 0 ? (
          <EmptyState title="No ticket yet">A problem you report appears here, with what our staff did about it.</EmptyState>
        ) : (
          <ul className="space-y-3">
            {tickets.map((ticket) => (
              <li key={ticket.id}>
                <Card className="space-y-2 text-sm">
                  <p className="font-medium">
                    {formatTicketNumber(ticket.number)} · {ticket.title}
                  </p>
                  <p className="text-muted">
                    {TICKET_STATUS_LABELS[ticket.status]} · sent {formatManilaDateTime(ticket.created_at)}
                    {ticket.closed_at ? ` · closed ${formatManilaDateTime(ticket.closed_at)}` : ""}
                  </p>
                  {ticket.description ? <p className="whitespace-pre-line">{ticket.description}</p> : null}
                  {ticket.resolution_note ? <p>Our note: {ticket.resolution_note}</p> : null}
                  {ticket.photos.length > 0 ? <PhotoLinks photos={ticket.photos} links={links} /> : null}
                  {ticket.status === "open" ? (
                    <ActionButton action={cancelMyTicketAction} hidden={{ id: ticket.id }} confirm="Cancel this ticket?">
                      Cancel this ticket
                    </ActionButton>
                  ) : null}
                </Card>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

export default function MyTicketsPage() {
  return (
    <>
      <PageHeading title="Maintenance tickets" lead="Report something that needs fixing in your place, and see what was done." />
      <Suspense fallback={<Loading label="Loading your tickets…" />}>
        <MyTickets />
      </Suspense>
    </>
  );
}
