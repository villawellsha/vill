// SPEC-07 section 6.4: the shop's two figures for the owner's dashboard, and
// the one-line summary for the launcher tile. Counts only; no customer details.
import type { Db } from "./db-core";
import { manilaDayRange } from "./format";

export type WeekKpi = { week: string; complete: boolean; values: { shop_revenue: number; shop_orders: number } };

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * `week` is a Monday as YYYY-MM-DD; the week runs Monday 00:00 to the next
 * Monday 00:00 in Manila. Returns null for anything that is not a real Monday.
 *
 *   shop_revenue  sum of `subtotal` of orders placed in the week, not cancelled
 *   shop_orders   orders placed in the week, not cancelled
 *
 * `complete` is false while the week is still running.
 */
export async function weekKpi(db: Db, week: string, now: Date = new Date()): Promise<WeekKpi | null> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(week)) return null;
  const monday = new Date(`${week}T00:00:00.000Z`);
  if (Number.isNaN(monday.getTime()) || monday.toISOString().slice(0, 10) !== week || monday.getUTCDay() !== 1) return null;
  const { start } = manilaDayRange(week);
  const end = new Date(new Date(start).getTime() + WEEK_MS).toISOString();
  const row = await db.get<{ revenue: number; orders: number }>(
    `select coalesce(sum(subtotal), 0)::int as revenue, count(*)::int as orders
       from orders where created_at >= $1 and created_at < $2 and status <> 'cancelled'`,
    [start, end],
  );
  return { week, complete: now.toISOString() >= end, values: { shop_revenue: row?.revenue ?? 0, shop_orders: row?.orders ?? 0 } };
}

/** "4 orders to pack": orders placed and not yet shipped (new or confirmed). Empty when there are none. */
export async function summaryLine(db: Db): Promise<string> {
  const row = await db.get<{ n: number }>("select count(*)::int as n from orders where status in ('new', 'confirmed')");
  const n = row?.n ?? 0;
  return n === 0 ? "" : `${n} order${n === 1 ? "" : "s"} to pack`;
}
