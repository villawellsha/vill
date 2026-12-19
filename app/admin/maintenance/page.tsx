import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Fold } from "@/components/inventory/crumbs";
import { NewTicketForm } from "@/components/maintenance/ticket-parts";
import { EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { formatManilaDateTime } from "@/lib/dates";
import { TICKET_STATUS_LABELS, formatTicketNumber, ticketIsOpen } from "@/lib/maintenance/constants";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Maintenance" };

/** Office staff see every ticket; a caretaker sees those of their properties (Row Level Security). */
async function Tickets({ searchParams }: Pick<PageProps<"/admin/maintenance">, "searchParams">) {
  const viewer = await requireAccess("/admin/maintenance");
  const isOffice = viewer.role === "staff" || viewer.role === "admin";
  const show = (await searchParams).show === "closed" ? "closed" : "open";
  const supabase = await createClient();
  const [{ data: tickets, error }, { data: units }, { data: beds }] = await Promise.all([
    supabase
      .from("maintenance_tickets")
      .select("id, number, unit_id, bed_id, title, status, is_blocking, lease_id, created_at, closed_at")
      .in("status", show === "open" ? ["open", "in_progress"] : ["resolved", "cancelled"])
      .order("is_blocking", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(300),
    supabase.from("units").select("id, code, name, rent_mode").order("code"),
    supabase.from("beds").select("id, unit_id, code").order("code"),
  ]);
  // Costs come from a function that answers office staff only; a caretaker gets none.
  const { data: costs } = isOffice && tickets?.length ? await supabase.rpc("ticket_costs", { p_ticket_ids: tickets.map((ticket) => ticket.id) }) : { data: null };
  const costOf = new Map((costs ?? []).map((row) => [row.ticket_id, row.cost_centavos]));
  const unitLabel = new Map((units ?? []).map((unit) => [unit.id, `${unit.code} · ${unit.name}`]));
  const bedLabel = new Map((beds ?? []).map((bed) => [bed.id, `${unitLabel.get(bed.unit_id) ?? "A unit"} · bed ${bed.code}`]));
  const places = [
    ...(units ?? []).map((unit) => ({ value: `unit:${unit.id}`, label: `${unit.code} · ${unit.name}${unit.rent_mode === "by_bed" ? " (the whole room)" : ""}` })),
    ...(beds ?? []).map((bed) => ({ value: `bed:${bed.id}`, label: bedLabel.get(bed.id) ?? bed.code })),
  ];
  const where = (ticket: { unit_id: string | null; bed_id: string | null }) =>
    (ticket.bed_id ? bedLabel.get(ticket.bed_id) : ticket.unit_id ? unitLabel.get(ticket.unit_id) : null) ?? "A place no longer in the inventory";

  return (
    <div className="space-y-4">
      <nav aria-label="Which tickets" className="flex flex-wrap gap-x-5 text-sm">
        <Link href="/admin/maintenance" className={`inline-flex min-h-11 items-center underline underline-offset-2 ${show === "open" ? "font-medium" : "text-brand"}`}>
          Open tickets
        </Link>
        <Link href="/admin/maintenance?show=closed" className={`inline-flex min-h-11 items-center underline underline-offset-2 ${show === "closed" ? "font-medium" : "text-brand"}`}>
          Closed tickets
        </Link>
      </nav>
      <Fold title="Open a ticket">
        {places.length === 0 ? <p className="text-sm text-muted">There is no unit or bed to open a ticket on yet.</p> : <NewTicketForm viewerId={viewer.id} places={places} idPrefix="new-ticket" />}
      </Fold>
      {error || !tickets ? (
        <Notice tone="error">The tickets could not be loaded. Reload the page to try again.</Notice>
      ) : tickets.length === 0 ? (
        <EmptyState title={show === "open" ? "No open ticket" : "No closed ticket yet"}>{show === "open" ? "Tickets opened by staff, caretakers and tenants appear here." : "Resolved and cancelled tickets appear here."}</EmptyState>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
          {tickets.map((ticket) => (
            <li key={ticket.id} className="px-4 py-3 text-sm">
              <Link href={`/admin/maintenance/${ticket.id}`} className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-2">
                {formatTicketNumber(ticket.number)} · {ticket.title}
              </Link>
              <p>{where(ticket)}</p>
              <p className="text-muted">
                {TICKET_STATUS_LABELS[ticket.status]}
                {ticket.is_blocking && ticketIsOpen(ticket.status) ? " · Blocking" : ""}
                {ticket.lease_id ? " · reported by the tenant" : ""} · opened {formatManilaDateTime(ticket.created_at)}
                {ticket.closed_at ? ` · closed ${formatManilaDateTime(ticket.closed_at)}` : ""}
                {(costOf.get(ticket.id) ?? 0) > 0 ? ` · cost ${formatPesos(costOf.get(ticket.id) ?? 0)}` : ""}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function MaintenancePage({ searchParams }: PageProps<"/admin/maintenance">) {
  return (
    <>
      <PageHeading title="Maintenance" lead="Tickets for repairs. A blocking ticket keeps a vacant place out of the listings until it is closed." />
      <Suspense fallback={<Loading label="Loading the tickets…" />}>
        <Tickets searchParams={searchParams} />
      </Suspense>
    </>
  );
}
