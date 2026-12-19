import { formatManilaDay } from "@/lib/dates";
import { formatPesos } from "@/lib/money";
import type { ListingRow, MoveInCost } from "@/lib/supabase/database.types";

/** Words for a listing, shared by every public page so they never disagree. */

export function availabilityText(listing: Pick<ListingRow, "status" | "available_from">): string {
  if (listing.status === "notice" && listing.available_from) return `Available from ${formatManilaDay(listing.available_from)}`;
  return "Available now";
}

export function rentText(listing: Pick<ListingRow, "monthly_rent_centavos">): string {
  return `${formatPesos(listing.monthly_rent_centavos)} a month`;
}

const months = (count: number) => `${count} ${count === 1 ? "month" : "months"}`;

export type CostLine = { label: string; note?: string; amount: string; strong?: boolean };

/**
 * Rule 44, as lines to print. The figures come from rentals.move_in_cost();
 * nothing is computed here, only formatted.
 */
export function costLines(cost: MoveInCost): { reserve: CostLine | null; lines: CostLine[] } {
  const lines: CostLine[] = [
    { label: "Deposit", note: months(cost.deposit_months), amount: formatPesos(cost.deposit_centavos) },
    { label: "Advance", note: months(cost.advance_months), amount: formatPesos(cost.advance_centavos) },
    { label: "First month's rent", amount: formatPesos(cost.first_rent_centavos) },
    { label: "Total to move in", amount: formatPesos(cost.total_centavos), strong: true },
  ];
  if (cost.holding_fee_centavos === 0) return { reserve: null, lines };
  return {
    reserve: {
      label: "Holding fee",
      note: "Paid to reserve. It is counted toward your first month's rent, so you never pay it twice.",
      amount: formatPesos(cost.holding_fee_centavos),
    },
    lines: [
      ...lines,
      { label: "Less the holding fee already paid", amount: `-${formatPesos(cost.holding_fee_centavos)}` },
      { label: "Left to pay at move-in", amount: formatPesos(cost.due_at_move_in_centavos), strong: true },
    ],
  };
}

/** "Water\nParking" → ["Water", "Parking"]. */
export function lines(text: string): string[] {
  return text.split("\n").map((line) => line.trim()).filter(Boolean);
}

export type MapPoint = { id: string; title: string; detail: string; href: string; latitude: number; longitude: number };

/** One point per listing that has a map point. Listings without one are simply not on the map. */
export function mapPoints(listings: readonly ListingRow[]): MapPoint[] {
  const points: MapPoint[] = [];
  for (const listing of listings) {
    const latitude = Number(listing.latitude);
    const longitude = Number(listing.longitude);
    if (listing.latitude === null || listing.longitude === null || !Number.isFinite(latitude) || !Number.isFinite(longitude)) continue;
    points.push({ id: listing.listing_id, title: listing.title, detail: rentText(listing), href: `/listings/${listing.listing_id}`, latitude, longitude });
  }
  return points;
}
