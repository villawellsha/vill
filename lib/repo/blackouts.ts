import { one, query } from "@/lib/db";
import type { Blackout, BlackoutSource } from "@/lib/types";

type Row = Record<string, unknown>;
const toBlackout = (r: Row): Blackout => ({
  id: Number(r.id),
  start_at: String(r.start_at),
  end_at: String(r.end_at),
  reason: String(r.reason),
  source: r.source as BlackoutSource,
});

export async function listBlackouts(opts: { from?: string; to?: string } = {}): Promise<Blackout[]> {
  // Blackouts that touch [from, to).
  const rows = await query("SELECT * FROM blackouts WHERE end_at > ? AND start_at < ? ORDER BY start_at", [
    opts.from ?? "0000",
    opts.to ?? "9999",
  ]);
  return rows.map(toBlackout);
}

export async function getBlackout(id: number): Promise<Blackout | null> {
  const r = await one("SELECT * FROM blackouts WHERE id = ?", [id]);
  return r ? toBlackout(r) : null;
}

export async function insertBlackout(b: Omit<Blackout, "id">): Promise<number> {
  const r = await one("INSERT INTO blackouts (start_at, end_at, reason, source) VALUES (?, ?, ?, ?) RETURNING id", [
    b.start_at,
    b.end_at,
    b.reason,
    b.source,
  ]);
  return Number(r!.id);
}

export async function deleteBlackout(id: number): Promise<void> {
  await query("DELETE FROM blackouts WHERE id = ?", [id]);
}
