import { addDays, manilaDate, manilaToIso } from "./dates";
import type { Db } from "./db-core";
import { MOVEMENT_SELECT, toView, type MovementView } from "./movements";
import { valueCentavos } from "./qty";
import { checkLedger, lowStockCount } from "./stock";

export type ChartDay = { date: string; receivedCentavos: number; usedCentavos: number };

/** Owner only: every figure here is a cost or value. */
export async function dashboard(db: Db, today: string) {
  const items = await db.all<{ kind: string; qty: number; avg_cost: number; active: boolean }>("select kind, qty, avg_cost, active from items");
  let consumable = 0;
  let reusable = 0;
  for (const item of items) {
    const value = valueCentavos(item.qty, item.avg_cost);
    if (item.kind === "consumable") consumable += value;
    else reusable += value;
  }
  const todayStart = manilaToIso(today);
  const todayCount = (await db.get<{ n: number }>("select count(*)::int as n from movements where created_at >= $1", [todayStart]))!.n;
  const latest = (await db.all<Parameters<typeof toView>[0]>(`${MOVEMENT_SELECT} where m.created_at >= $1 order by m.id desc limit 6`, [todayStart])).map((r) =>
    toView(r, "owner"),
  ) as MovementView[];

  const first = addDays(today, -6);
  const chart: ChartDay[] = Array.from({ length: 7 }, (_, i) => ({ date: addDays(first, i), receivedCentavos: 0, usedCentavos: 0 }));
  const moves = await db.all<{ type: string; qty_delta: number; unit_cost: number | null; created_at: string }>(
    "select type, qty_delta, unit_cost, created_at from movements where type in ('receive', 'use') and created_at >= $1",
    [manilaToIso(first)],
  );
  for (const m of moves) {
    const day = chart.find((d) => d.date === manilaDate(m.created_at));
    if (!day) continue;
    const value = valueCentavos(Math.abs(m.qty_delta), m.unit_cost ?? 0);
    if (m.type === "receive") day.receivedCentavos += value;
    else day.usedCentavos += value;
  }
  return {
    activeItems: items.filter((i) => i.active).length,
    totalValueCentavos: consumable + reusable,
    consumableValueCentavos: consumable,
    reusableValueCentavos: reusable,
    lowCount: await lowStockCount(db),
    todayCount,
    latest,
    chart,
    ledgerDiffs: (await checkLedger(db)).length,
  };
}
