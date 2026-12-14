import { getDb } from "@/lib/db";

export function countHits(bucket: string, ip: string, sinceMs: number): number {
  const r = getDb()
    .prepare("SELECT COUNT(*) AS n FROM rate_hits WHERE bucket = ? AND ip = ? AND at >= ?")
    .get(bucket, ip, sinceMs) as { n: number };
  return Number(r.n);
}

export function recordHit(bucket: string, ip: string, atMs: number): void {
  const db = getDb();
  db.prepare("INSERT INTO rate_hits (bucket, ip, at) VALUES (?, ?, ?)").run(bucket, ip, atMs);
  // Keep the table small: nothing older than a day is ever consulted.
  db.prepare("DELETE FROM rate_hits WHERE at < ?").run(atMs - 86_400_000);
}

export function clearHits(bucket: string, ip: string): void {
  getDb().prepare("DELETE FROM rate_hits WHERE bucket = ? AND ip = ?").run(bucket, ip);
}
