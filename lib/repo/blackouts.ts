import { getDb } from "@/lib/db";
import type { Blackout, BlackoutSource } from "@/lib/types";

type Row = Record<string, unknown>;
const toBlackout = (r: Row): Blackout => ({
  id: Number(r.id),
  start_at: String(r.start_at),
  end_at: String(r.end_at),
  reason: String(r.reason),
  source: r.source as BlackoutSource,
});

export function listBlackouts(opts: { from?: string; to?: string } = {}): Blackout[] {
  // Blackouts that touch [from, to).
  const rows = getDb()
    .prepare("SELECT * FROM blackouts WHERE end_at > ? AND start_at < ? ORDER BY start_at")
    .all(opts.from ?? "0000", opts.to ?? "9999") as Row[];
  return rows.map(toBlackout);
}

export function getBlackout(id: number): Blackout | null {
  const r = getDb().prepare("SELECT * FROM blackouts WHERE id = ?").get(id) as Row | undefined;
  return r ? toBlackout(r) : null;
}

export function insertBlackout(b: Omit<Blackout, "id">): number {
  const res = getDb()
    .prepare("INSERT INTO blackouts (start_at, end_at, reason, source) VALUES (?, ?, ?, ?)")
    .run(b.start_at, b.end_at, b.reason, b.source);
  return Number(res.lastInsertRowid);
}

export function deleteBlackout(id: number): void {
  getDb().prepare("DELETE FROM blackouts WHERE id = ?").run(id);
}
