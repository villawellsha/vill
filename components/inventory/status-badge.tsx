import { formatManilaDay } from "@/lib/dates";
import { STATUS_LABELS } from "@/lib/inventory/constants";
import type { InventoryStatus } from "@/lib/supabase/database.types";

const tones: Record<InventoryStatus, string> = {
  draft: "border-line bg-wash text-muted",
  available: "border-ok/30 bg-ok-wash text-ok",
  reserved: "border-warn/30 bg-warn-wash text-warn",
  occupied: "border-line bg-paper text-ink",
  notice: "border-warn/30 bg-warn-wash text-warn",
  maintenance: "border-danger/30 bg-danger-wash text-danger",
  inactive: "border-line bg-wash text-muted",
};

/** The status in words, never by colour alone. */
export function StatusBadge({ status, availableFrom }: { status: InventoryStatus; availableFrom?: string | null }) {
  return (
    <span className={`inline-block rounded-full border px-2 py-0.5 text-xs font-medium ${tones[status]}`}>
      {STATUS_LABELS[status]}
      {status === "notice" && availableFrom ? `, free from ${formatManilaDay(availableFrom)}` : ""}
    </span>
  );
}

export function PublishedBadge({ published }: { published: boolean }) {
  return (
    <span className={`inline-block rounded-full border px-2 py-0.5 text-xs font-medium ${published ? "border-brand/30 bg-paper text-brand" : "border-line bg-wash text-muted"}`}>
      {published ? "Published" : "Not published"}
    </span>
  );
}
