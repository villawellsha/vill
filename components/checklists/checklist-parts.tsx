import { Facts } from "@/components/inventory/crumbs";
import { Card } from "@/components/ui";
import { ASSET_CONDITION_LABELS } from "@/lib/assets/constants";
import { formatPesos } from "@/lib/money";
import { signedUrl } from "@/lib/storage";
import type { DepositSummary, InspectionItemRow } from "@/lib/supabase/database.types";
import type { ServerSupabase } from "@/lib/supabase/server";

/** Signed links (10 minutes) for every photo of these lines. A photo the viewer may not open has none. */
export async function photoLinks(supabase: ServerSupabase, items: readonly Pick<InspectionItemRow, "photos">[]): Promise<Map<string, string | null>> {
  const paths = [...new Set(items.flatMap((item) => item.photos))];
  return new Map(await Promise.all(paths.map(async (path) => [path, await signedUrl(supabase, path)] as const)));
}

export function PhotoLinks({ photos, links }: { photos: readonly string[]; links: Map<string, string | null> }) {
  if (photos.length === 0) return <p className="text-sm text-muted">No photo yet.</p>;
  return (
    <ul className="flex flex-wrap gap-x-4 text-sm">
      {photos.map((path, index) => {
        const link = links.get(path);
        return (
          <li key={path}>
            {link ? (
              <a href={link} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
                Photo {index + 1}
              </a>
            ) : (
              <span className="inline-flex min-h-11 items-center text-muted">Photo {index + 1} (cannot be opened from this account)</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The lines of a checklist, read-only (a completed checklist, or the tenant's view). */
export function ChecklistLines({ items, links, moveOut }: { items: readonly InspectionItemRow[]; links: Map<string, string | null>; moveOut: boolean }) {
  return (
    <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
      {items.map((item) => (
        <li key={item.id} className="space-y-1 px-4 py-3 text-sm">
          <p className="font-medium">{item.label}</p>
          <p>
            {moveOut ? `At move-in: ${item.move_in_condition ? ASSET_CONDITION_LABELS[item.move_in_condition] : "not recorded"} · At move-out: ` : "Condition: "}
            <span className="font-medium">{item.condition ? ASSET_CONDITION_LABELS[item.condition] : "Not set"}</span>
          </p>
          {item.damage_centavos > 0 ? <p className="text-danger">Damage: {formatPesos(item.damage_centavos)}</p> : null}
          {item.note ? <p className="whitespace-pre-line">{item.note}</p> : null}
          <PhotoLinks photos={item.photos} links={links} />
        </li>
      ))}
    </ul>
  );
}

/** Rule 22: what completing the move-out checklist did to the deposit. */
export function DepositSummaryCard({ summary }: { summary: DepositSummary }) {
  const damages = summary.damages ?? [];
  const charges = summary.charges ?? [];
  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-medium">Damage summary and deposit</h2>
      <Facts
        rows={[
          ["Deposit held before", formatPesos(summary.deposit_before_centavos ?? 0)],
          ["Damage", damages.length === 0 ? "None" : formatPesos(summary.damage_total_centavos ?? 0)],
          ["Unpaid charges taken from the deposit", formatPesos(summary.charges_deducted_centavos ?? 0)],
          ...((summary.damage_charge_centavos ?? 0) > 0
            ? ([["Damage beyond the deposit, charged to the tenant", formatPesos(summary.damage_charge_centavos ?? 0)]] as [string, string][])
            : []),
          ["Left to return to the tenant", formatPesos(summary.to_refund_centavos ?? 0)],
        ]}
      />
      {damages.length > 0 || charges.length > 0 ? (
        <ul className="divide-y divide-line rounded-lg border border-line text-sm">
          {damages.map((damage, index) => (
            <li key={`d${index}`} className="flex flex-wrap justify-between gap-x-4 px-4 py-2">
              <span>Damage: {damage.label}</span>
              <span className="tabular-nums">
                {formatPesos(damage.amount_centavos)}
                {damage.deducted_centavos < damage.amount_centavos ? ` (${formatPesos(damage.deducted_centavos)} from the deposit)` : ""}
              </span>
            </li>
          ))}
          {charges.map((charge) => (
            <li key={charge.charge_id} className="flex flex-wrap justify-between gap-x-4 px-4 py-2">
              <span>Unpaid charge: {charge.label}</span>
              <span className="tabular-nums">{formatPesos(charge.deducted_centavos)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </Card>
  );
}
