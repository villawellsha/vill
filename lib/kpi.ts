// What the owner's dashboard pulls from this app (SPEC-07 6.4), and the one
// line shown on the launcher tile. Weeks are Monday to Sunday, Manila time.
import { addDays, isDate, manilaToIso } from "./dates";
import type { Db } from "./db-core";
import { valueCentavos } from "./qty";
import { lowStockCount, SHOP_SALE_PURPOSE } from "./stock";

/** Centavos to whole pesos, rounded half up. */
export function pesosHalfUp(centavos: number): number {
  return Math.floor((centavos + 50) / 100);
}

export function isMonday(date: string): boolean {
  return isDate(date) && new Date(`${date}T00:00:00Z`).getUTCDay() === 1;
}

export type WeekKpi = {
  week: string;
  complete: boolean;
  values: Partial<Record<"direct_costs" | "shop_cogs" | "losses_value" | "low_stock_items", number>>;
};

/**
 * direct_costs     peso value of uses in the week, except purpose "Shop sale"
 * shop_cogs        peso value of uses in the week with purpose "Shop sale"
 * losses_value     peso value of negative adjustments in the week
 * low_stock_items  items low or out of stock at the end of the week
 *                  (for a week still running: right now)
 * A week that has not started yet has no figures: they are left out, never sent as zero.
 */
export async function weekKpi(db: Db, week: string, now: Date = new Date()): Promise<WeekKpi> {
  const start = manilaToIso(week);
  const end = manilaToIso(addDays(week, 7));
  const moment = now.toISOString();
  const complete = moment >= end;
  if (moment < start) return { week, complete: false, values: {} };

  const moves = await db.all<{ type: string; qty_delta: number; unit_cost: number | null; purpose: string | null }>(
    "select type, qty_delta, unit_cost, purpose from movements where created_at >= $1 and created_at < $2 and (type = 'use' or (type = 'adjust' and qty_delta < 0))",
    [start, end],
  );
  let direct = 0;
  let cogs = 0;
  let losses = 0;
  for (const m of moves) {
    const value = valueCentavos(Math.abs(m.qty_delta), m.unit_cost ?? 0);
    if (m.type === "adjust") losses += value;
    else if (m.purpose === SHOP_SALE_PURPOSE) cogs += value;
    else direct += value;
  }
  // The ledger gives the quantity each item had at the end of the week.
  const until = complete ? end : new Date(now.getTime() + 1).toISOString();
  const low = await db.get<{ n: number }>(
    `select count(*)::int as n from items i
      where i.active and i.created_at < $1
        and coalesce((select sum(m.qty_delta) from movements m where m.item_id = i.id and m.created_at < $1), 0) <= i.min_on_hand`,
    [until],
  );
  return { week, complete, values: { direct_costs: pesosHalfUp(direct), shop_cogs: pesosHalfUp(cogs), losses_value: pesosHalfUp(losses), low_stock_items: low?.n ?? 0 } };
}

/** "6 items low" for the launcher tile; "" when nothing is low. */
export async function summaryLine(db: Db): Promise<string> {
  const low = await lowStockCount(db);
  return low === 0 ? "" : `${low} item${low === 1 ? "" : "s"} low`;
}
