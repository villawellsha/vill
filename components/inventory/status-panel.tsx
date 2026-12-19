import { StatusBadge } from "@/components/inventory/status-badge";
import { StatusForm } from "@/components/inventory/status-form";
import { Card } from "@/components/ui";
import { formatManilaDateTime } from "@/lib/dates";
import { STATUS_LABELS, STATUS_SOURCE_LABELS } from "@/lib/inventory/constants";
import { createClient } from "@/lib/supabase/server";
import type { InventoryStatus } from "@/lib/supabase/database.types";

const LOG_ROWS = 30;

/**
 * The status of a unit or bed, the form to set it by hand (rules 3 and 5),
 * and its log (rule 9).
 */
export async function StatusPanel({
  kind,
  id,
  status,
  availableFrom,
  derived,
  canEdit,
}: {
  kind: "unit" | "bed";
  id: string;
  status: InventoryStatus;
  availableFrom: string | null;
  /** A unit rented by the bed: its status follows its beds (rule 6). */
  derived: boolean;
  canEdit: boolean;
}) {
  const supabase = await createClient();
  const { data: log, error } = await supabase
    .from("status_log")
    .select("id, old_status, new_status, source, reason, actor_id, created_at")
    .eq(kind === "unit" ? "unit_id" : "bed_id", id)
    .order("created_at", { ascending: false })
    .limit(LOG_ROWS);
  const actorIds = [...new Set((log ?? []).map((row) => row.actor_id).filter((value): value is string => value !== null))];
  // Staff read every profile; a caretaker reads only their own, so other names stay hidden from them.
  const { data: people } = actorIds.length > 0 ? await supabase.from("profiles").select("id, full_name, email").in("id", actorIds) : { data: [] };
  const nameOf = (actorId: string | null) => {
    if (!actorId) return "System";
    const person = (people ?? []).find((row) => row.id === actorId);
    return person ? person.full_name || person.email || "Staff" : "Staff";
  };

  return (
    <Card className="space-y-4">
      <h2 className="text-lg font-medium">Status</h2>
      <p>
        <StatusBadge status={status} availableFrom={availableFrom} />
      </p>
      {derived ? (
        <p className="text-sm text-muted">This unit is rented by the bed, so its status follows its beds and is not set by hand. Set the status of a bed instead.</p>
      ) : status === "occupied" || status === "reserved" || status === "notice" ? (
        <p className="text-sm text-muted">
          {status === "reserved" ? "A reservation holds it." : "A lease is active on it."} Its status cannot be set by hand until that ends.
        </p>
      ) : canEdit ? (
        <>
          <p className="text-sm text-muted">Occupied is set only by an active lease, and Reserved only by a reservation.</p>
          <StatusForm kind={kind} id={id} current={status} />
        </>
      ) : null}

      <div>
        <h3 className="font-medium">Status log</h3>
        {error ? (
          <p className="mt-1 text-sm text-danger" role="alert">
            The log could not be loaded. Reload the page to try again.
          </p>
        ) : !log || log.length === 0 ? (
          <p className="mt-1 text-sm text-muted">No changes yet.</p>
        ) : (
          <ol className="mt-2 space-y-2 text-sm">
            {log.map((row) => (
              <li key={row.id} className="border-l-2 border-line pl-3">
                <p>
                  {row.old_status ? `${STATUS_LABELS[row.old_status]} → ` : ""}
                  <span className="font-medium">{STATUS_LABELS[row.new_status]}</span>
                </p>
                <p className="text-muted">
                  {formatManilaDateTime(row.created_at)} · {STATUS_SOURCE_LABELS[row.source] ?? row.source} · {nameOf(row.actor_id)}
                </p>
                {row.reason ? <p>{row.reason}</p> : null}
              </li>
            ))}
          </ol>
        )}
        {log && log.length === LOG_ROWS ? <p className="mt-2 text-xs text-muted">Showing the latest {LOG_ROWS} changes.</p> : null}
      </div>
    </Card>
  );
}
