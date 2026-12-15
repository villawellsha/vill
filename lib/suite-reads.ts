// What this app asks its neighbours (SPEC-07 4.3): signed GETs with a
// 3-second timeout that never throw. With the neighbour's SUITE_URL_* unset
// no request is made at all.
import type { Db } from "./db-core";
import { isVariantList, reconciliationView, type ShopVariant } from "./shop";
import type { Suite } from "./suite/suite";

const HOUR = 60 * 60 * 1000;

type StaffList = { staff: { display_name: string }[] };

function isStaffList(json: unknown): boolean {
  const list = (json as { staff?: unknown } | null)?.staff;
  return Array.isArray(list) && list.every((p) => p && typeof p.display_name === "string");
}

/**
 * Display names of current employees from hr, for the name picker at login.
 * Remembered for an hour; an older copy is used (with its "as of" time) when
 * hr does not answer. Empty when the hr link is off or nothing is remembered:
 * the login form then shows its plain name box.
 */
export async function staffNames(suite: Suite): Promise<{ names: string[]; asOf: string | null; stale: boolean }> {
  const result = await suite.read<StaffList>("hr", "/api/suite/staff", { maxAgeMs: HOUR, validate: isStaffList });
  const names = [...new Set((result.data?.staff ?? []).map((p) => p.display_name.trim()).filter((name) => name && name.length <= 40))];
  return { names: names.sort((a, b) => a.localeCompare(b)), asOf: names.length ? result.asOf : null, stale: names.length > 0 && result.stale };
}

/** The reconciliation page: the shop's linked variants, always asked afresh, beside our own numbers. */
export async function loadReconciliation(suite: Suite, db: Db) {
  const linkOn = suite.runtime().config.urls.shop !== null;
  const result = linkOn
    ? await suite.read<{ variants: ShopVariant[] }>("shop", "/api/suite/variants?linked=1", { validate: isVariantList })
    : { data: null, asOf: null, stale: false };
  const view = await reconciliationView(db, result.data?.variants ?? null);
  return { linkOn, answered: result.data !== null && !result.stale, asOf: result.asOf, stale: result.stale, ...view };
}
