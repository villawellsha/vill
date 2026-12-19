import { StatusBadge } from "@/components/inventory/status-badge";
import { Card } from "@/components/ui";
import type { InventoryStatus } from "@/lib/supabase/database.types";

/** The status of a unit or bed. Changing it by hand, and the log, arrive with build step 5. */
export async function StatusPanel({
  status,
  availableFrom,
  derived,
}: {
  kind: "unit" | "bed";
  id: string;
  status: InventoryStatus;
  availableFrom: string | null;
  /** A unit rented by the bed: its status follows its beds (rule 6). */
  derived: boolean;
  canEdit: boolean;
}) {
  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-medium">Status</h2>
      <p>
        <StatusBadge status={status} availableFrom={availableFrom} />
      </p>
      {derived ? <p className="text-sm text-muted">This unit is rented by the bed, so its status follows its beds and is not set by hand.</p> : null}
    </Card>
  );
}
