import { insertMany, writeTx, type Db } from "./db-core";
import { activeAlarms } from "./kpi/alarms";
import { loadDataset } from "./kpi/series";
import { addWeeks, manilaDate, mondayOf } from "./kpi/weeks";

// ─────────────────────────────────────────────────────────────────────────────
// Placeholder data: 26 weeks of INVENTED numbers so the dashboard has something
// to show on first boot. None of it is the villa's real figures. The owner runs
// `npm run db:empty`, sets real targets and starts entering.
//
// The numbers depend only on the week's position (0 = oldest, 25 = newest) and
// a fixed random seed, so every fresh database tells the same story; only the
// dates move with the day the seed runs.
// ─────────────────────────────────────────────────────────────────────────────

export const SEED_WEEKS = 26;
const RANDOM_SEED = 20260614;

/** Small deterministic random number generator (mulberry32). */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PEAK_WEEKS = [6, 19, 24]; // busier weeks around holidays
const BAD_WEEK = 11; // the typhoon
const GAP_WEEK = 14; // weekend slots not recorded

const NOTES: Record<number, string> = {
  [BAD_WEEK]: "Typhoon, 2 events moved",
  22: "New laundry service, higher cost",
  24: "Launched FB ads",
};

/** A higher revenue bar for the peak weeks. */
const REVENUE_OVERRIDES: Record<number, number> = { 6: 75000, 19: 80000, 24: 80000 };

type Row = Record<string, number | null>;

// The last five weeks are written out by hand because the story depends on them:
//  - gross margin under 65% for the final 3 weeks (direct costs crept up)
//  - cancellations above 1 for the final 4 weeks
//  - enquiries under 40 for four weeks (in alarm two weeks ago), recovered in the final week
const TAIL: Record<number, Row> = {
  21: { revenue: 71800, direct_costs: 21900, cash_collected: 68300, enquiries: 36, reservations: 13, confirmed: 9, bookings_held: 9, cancellations: 1, overdue_balances: 0, weekend_slots_pct: 83.3, opex_payroll: 11600, opex_marketing: 2700 },
  22: { revenue: 69400, direct_costs: 22600, cash_collected: 63900, enquiries: 33, reservations: 12, confirmed: 8, bookings_held: 9, cancellations: 2, overdue_balances: 1, weekend_slots_pct: 75, opex_payroll: 11600, opex_marketing: 2600 },
  23: { revenue: 73200, direct_costs: 26500, cash_collected: 70500, enquiries: 34, reservations: 13, confirmed: 9, bookings_held: 9, cancellations: 3, overdue_balances: 0, weekend_slots_pct: 83.3, opex_payroll: 11600, opex_marketing: 2800 },
  24: { revenue: 77600, direct_costs: 28800, cash_collected: 81200, enquiries: 37, reservations: 14, confirmed: 9, bookings_held: 10, cancellations: 2, overdue_balances: 1, weekend_slots_pct: 91.7, opex_payroll: 12900, opex_marketing: 4600 },
  25: { revenue: 71300, direct_costs: 27400, cash_collected: 66400, enquiries: 49, reservations: 17, confirmed: 11, bookings_held: 9, cancellations: 2, overdue_balances: 0, weekend_slots_pct: 83.3, opex_payroll: 11600, opex_marketing: 4400 },
};

const round = (n: number, step: number) => Math.round(n / step) * step;

/** The 26 rows of values, oldest first. Pure: no dates, no database. */
export function seedRows(): Row[] {
  const random = rng(RANDOM_SEED);
  const between = (lo: number, hi: number) => lo + (hi - lo) * random();
  const pick = (weights: number[]) => {
    let r = random();
    for (let i = 0; i < weights.length; i++) {
      if ((r -= weights[i]) < 0) return i;
    }
    return weights.length - 1;
  };

  return Array.from({ length: SEED_WEEKS }, (_, i) => {
    const peak = PEAK_WEEKS.includes(i);
    const bad = i === BAD_WEEK;
    const factor = peak ? 1.27 : bad ? 0.52 : 1;

    const revenue = round((57000 + 650 * i) * between(0.92, 1.09) * factor, 100);
    const enquiries = Math.round(between(39, 52) + i * 0.15 + (peak ? 6 : 0) - (bad ? 12 : 0));
    const reservations = Math.max(1, Math.round(enquiries * between(0.33, 0.42)));
    const confirmed = Math.min(reservations, Math.max(1, Math.round(enquiries * between(0.19, 0.28))));
    const row: Row = {
      revenue,
      cash_collected: round(revenue * between(0.86, 1.12), 100),
      direct_costs: round(revenue * between(0.27, 0.32), 100),
      opex_payroll: (i >= 13 ? 11600 : 11200) + (peak ? 1300 : 0),
      opex_utilities: round(between(6800, 8600), 50),
      opex_marketing: round(between(2000, 3200), 100),
      opex_other: bad ? 9800 : round(between(1500, 5500), 100),
      enquiries,
      reservations,
      confirmed,
      bookings_held: Math.max(1, Math.round(revenue / between(7000, 8600))),
      weekend_slots_pct: i === GAP_WEEK ? null : Math.round(((bad ? 5 : peak ? 12 : 8 + pick([0.2, 0.3, 0.3, 0.2])) / 12) * 1000) / 10,
      cancellations: bad ? 2 : pick([0.55, 0.37, 0.08]),
      overdue_balances: pick([0.75, 0.2, 0.05]),
    };
    return { ...row, ...TAIL[i] };
  });
}

export type SeedResult = { weeks: string[] };

/**
 * Loads the placeholder data. The 26 weeks end at the last completed week
 * before `today` (a Manila date). Throws, writing nothing, if the data breaks
 * its own promises.
 */
export async function seed(db: Db, today: string = manilaDate()): Promise<SeedResult> {
  const last = addWeeks(mondayOf(today), -1);
  const weeks = Array.from({ length: SEED_WEEKS }, (_, i) => addWeeks(last, i - (SEED_WEEKS - 1)));
  const rows = seedRows();

  await writeTx(db, async (t) => {
    const metrics = new Map((await t.all<{ id: number; key: string; kind: string }>("select id, key, kind from metrics")).map((m) => [m.key, m]));
    const id = (key: string) => {
      const metric = metrics.get(key);
      if (!metric || metric.kind !== "entered") throw new Error(`Seed: "${key}" is not an entered metric.`);
      return metric.id;
    };
    const entries: unknown[][] = [];
    rows.forEach((row, i) => {
      for (const [key, value] of Object.entries(row)) {
        if (value !== null) entries.push([id(key), weeks[i], value, "manual"]);
      }
    });
    await insertMany(t, "entries", ["metric_id", "week_start", "value", "source"], entries);
    await insertMany(t, "targets_override", ["metric_id", "week_start", "target"], Object.entries(REVENUE_OVERRIDES).map(([i, target]) => [id("revenue"), weeks[Number(i)], target]));
    await insertMany(t, "notes", ["week_start", "text"], Object.entries(NOTES).map(([i, text]) => [weeks[Number(i)], text]));
    await t.run("update app_meta set seeded = true where id = 1");
    await verifySeed(t, weeks);
  });
  return { weeks };
}

/** The seed checks its own promises and fails loudly (rolling back) if one does not hold. */
export async function verifySeed(db: Db, weeks: string[]): Promise<void> {
  const fail = (message: string): never => {
    throw new Error(`Seed self-check failed: ${message}`);
  };

  const funnel = await db.all<{ week_start: string; key: string; value: number }>(
    `select e.week_start, m.key, e.value from entries e join metrics m on m.id = e.metric_id
     where m.key in ('enquiries','reservations','confirmed')`,
  );
  const byWeek = new Map<string, Record<string, number>>();
  for (const r of funnel) byWeek.set(r.week_start, { ...byWeek.get(r.week_start), [r.key]: r.value });
  if (byWeek.size !== weeks.length) fail(`expected funnel numbers for ${weeks.length} weeks, found ${byWeek.size}.`);
  for (const [week, f] of byWeek) {
    if (!(f.confirmed <= f.reservations && f.reservations <= f.enquiries)) {
      fail(`funnel is inconsistent in week ${week}: ${f.enquiries} enquiries, ${f.reservations} reservations, ${f.confirmed} confirmed.`);
    }
  }

  const slots = (await db.get<{ n: number }>("select count(*)::int as n from entries e join metrics m on m.id = e.metric_id where m.key = 'weekend_slots_pct'"))?.n ?? 0;
  if (slots !== weeks.length - 1) fail(`expected exactly one week without weekend slots, found ${weeks.length - slots}.`);

  // Exactly two metrics in alarm at the reference week, and no others.
  const ds = await loadDataset(db);
  const alarms = activeAlarms(ds, weeks[weeks.length - 1]);
  const found = alarms.map((a) => `${a.metric.key} (${a.streak} weeks)`).sort().join(", ");
  const expected = "cancellations (4 weeks), gross_margin_pct (3 weeks)";
  if (found !== expected) fail(`expected exactly these alarms at ${weeks[weeks.length - 1]}: ${expected}. Found: ${found || "none"}.`);
}
