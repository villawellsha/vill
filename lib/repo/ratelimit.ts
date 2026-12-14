import { one, query } from "@/lib/db";

export async function countHits(bucket: string, ip: string, sinceMs: number): Promise<number> {
  const r = await one<{ n: number }>(
    "SELECT COUNT(*)::int AS n FROM rate_hits WHERE bucket = ? AND ip = ? AND at >= ?",
    [bucket, ip, sinceMs],
  );
  return Number(r?.n ?? 0);
}

export async function recordHit(bucket: string, ip: string, atMs: number): Promise<void> {
  await query("INSERT INTO rate_hits (bucket, ip, at) VALUES (?, ?, ?)", [bucket, ip, atMs]);
  // Keep the table small: nothing older than a day is ever consulted.
  await query("DELETE FROM rate_hits WHERE at < ?", [atMs - 86_400_000]);
}

export async function clearHits(bucket: string, ip: string): Promise<void> {
  await query("DELETE FROM rate_hits WHERE bucket = ? AND ip = ?", [bucket, ip]);
}
