// The HR system's own signed endpoints under /api/suite/ (SPEC-07 6.4, 6.5;
// exact JSON in SUITE-CONTRACT). Each takes the suite handle so tests can run
// them against an in-memory database; the route files pass the real one.
// `suiteRoute` checks the signature and the allow-list first: an unsigned
// caller, or an app not on the list, gets 401 and nothing else.
import { isDate, manilaToday } from "./dates";
import type { Db } from "./db-core";
import { badRequest } from "./suite/http";
import { suiteRoute } from "./suite/routes";
import type { Suite } from "./suite/suite";
import { isMonday, onLeaveOn, staffList, summaryLine, weekKpi } from "./suite-data";

// The kit's SuiteDb has the same four methods as this app's Db.
const asDb = (db: unknown) => db as Db;

/** GET /api/suite/staff → {"staff":[{employee_no, display_name, department, position}]} */
export const staffRoute = (suite: Suite) =>
  suiteRoute(suite, { allow: ["book", "stock", "shop", "kpi"] }, async ({ db }) => ({ staff: await staffList(asDb(db)) }));

/** GET /api/suite/on-leave?date=YYYY-MM-DD → {"date":"...","on_leave":[{display_name}]} */
export const onLeaveRoute = (suite: Suite) =>
  suiteRoute(suite, { allow: ["book"] }, async ({ db, url }) => {
    const date = url.searchParams.get("date") ?? "";
    if (!isDate(date)) return badRequest();
    return { date, on_leave: await onLeaveOn(asDb(db), date) };
  });

/** GET /api/suite/summary → {"line":"2 leave requests waiting"} */
export const summaryRoute = (suite: Suite) => suiteRoute(suite, { allow: ["kpi"] }, async ({ db }) => ({ line: await summaryLine(asDb(db)) }));

/** GET /api/suite/kpi?week=YYYY-MM-DD (a Monday) → {"week","complete","values":{attendance_pct, late_count}} */
export const kpiRoute = (suite: Suite) =>
  suiteRoute(suite, { allow: ["kpi"] }, async ({ db, url }) => {
    const week = url.searchParams.get("week") ?? "";
    if (!isMonday(week)) return badRequest();
    return weekKpi(asDb(db), week, manilaToday(suite.runtime().now?.() ?? new Date()));
  });
