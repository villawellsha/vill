// The shop's own signed endpoints under /api/suite/ (SUITE-CONTRACT.md), built
// from a Suite so the tests can run them without Next. The files under
// app/api/suite/ are one line each.
import type { Db } from "./db-core";
import { summaryLine, weekKpi } from "./suite-kpi";
import { linkedVariants, shopHandlers } from "./suite-links";
import { badRequest } from "./suite/http";
import { eventsRoute, suiteRoute } from "./suite/routes";
import type { Suite } from "./suite/suite";

// The kit's SuiteDb and the app's Db have the same four methods.
const asDb = (db: unknown) => db as Db;

/** POST /api/suite/events: `stock.changed` from inventory (and the kit's own test event from anyone). */
export const shopEventsRoute = (suite: Suite) => eventsRoute(suite, { allow: ["stock"], handlers: shopHandlers });

/** GET /api/suite/variants?linked=1 (caller `stock`): for inventory's reconciliation page. Always the linked variants only. */
export const variantsRoute = (suite: Suite) => suiteRoute(suite, { allow: ["stock"] }, async ({ db }) => ({ variants: await linkedVariants(asDb(db)) }));

/** GET /api/suite/kpi?week=YYYY-MM-DD (caller `kpi`). The week must be a Monday, else 400. */
export const kpiRoute = (suite: Suite) =>
  suiteRoute(suite, { allow: ["kpi"] }, async ({ db, url }) => {
    const answer = await weekKpi(asDb(db), url.searchParams.get("week") ?? "", suite.runtime().now?.() ?? new Date());
    return answer ?? badRequest();
  });

/** GET /api/suite/summary (caller `kpi`): the launcher tile's one line. */
export const summaryRoute = (suite: Suite) => suiteRoute(suite, { allow: ["kpi"] }, async ({ db }) => ({ line: await summaryLine(asDb(db)) }));
