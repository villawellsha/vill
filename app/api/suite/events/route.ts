import { suite } from "@/lib/suite-app";
import { shopEventsRoute } from "@/lib/suite-routes";

export const dynamic = "force-dynamic";
// `stock.changed` from inventory; see lib/suite-links.ts.
export const POST = shopEventsRoute(suite);
