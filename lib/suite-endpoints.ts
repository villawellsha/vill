// This app's own signed read endpoints (SUITE-CONTRACT, "stock" and "Every
// app"). Each entry carries its allow-list and its handler, so the route file
// and the tests use the very same pair.
import { bookingCosts } from "./bookings";
import { isMonday, summaryLine, weekKpi } from "./kpi";
import { sellableItems } from "./shop";
import { badRequest } from "./suite/http";
import type { SuiteRouteContext } from "./suite/routes";
import type { SuiteApp } from "./suite/types";
import { appDb, ownUrl, suiteRuntime } from "./suite-link";

type Endpoint = { allow: readonly SuiteApp[]; handler: (context: SuiteRouteContext) => Promise<unknown> };

const MAX_CODES = 50;
const base = (context: SuiteRouteContext) => ownUrl(suiteRuntime(), context.url.origin);

export const ENDPOINTS = {
  /** GET /api/suite/summary → {"line":"6 items low"} */
  summary: {
    allow: ["kpi"],
    handler: async ({ db }) => ({ line: await summaryLine(appDb(db)) }),
  },
  /** GET /api/suite/kpi?week=YYYY-MM-DD (a Monday) */
  kpi: {
    allow: ["kpi"],
    handler: async ({ db, url }) => {
      const week = url.searchParams.get("week") ?? "";
      if (!isMonday(week)) return badRequest();
      return weekKpi(appDb(db), week);
    },
  },
  /** GET /api/suite/bookings/costs?codes=A,B (at most 50) */
  bookingCosts: {
    allow: ["book"],
    handler: async (context) => {
      const codes = (context.url.searchParams.get("codes") ?? "").split(",").map((c) => c.trim()).filter(Boolean);
      if (codes.length === 0 || codes.length > MAX_CODES) return badRequest();
      return { costs: await bookingCosts(appDb(context.db), codes, base(context)) };
    },
  },
  /** GET /api/suite/items?sellable=1 */
  items: {
    allow: ["shop"],
    handler: async (context) => {
      if (context.url.searchParams.get("sellable") !== "1") return badRequest();
      return { items: await sellableItems(appDb(context.db), base(context)) };
    },
  },
} satisfies Record<string, Endpoint>;
