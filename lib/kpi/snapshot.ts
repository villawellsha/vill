import type { Sql } from "@/lib/db/sql";

/**
 * Scheduled job 9 (SPEC §8.3, rule 71): one occupancy_daily row per unit and
 * bed for the Manila day. The database function also fills in days the route
 * missed, from the status log. Returns how many rows were written; running it
 * again the same day writes none.
 */
export async function writeOccupancySnapshot(sql: Sql): Promise<number> {
  const [row] = await sql.query<{ written: number }>("select rentals.write_occupancy_snapshot()::int as written");
  return row?.written ?? 0;
}
