import { suiteRoute } from "@/lib/suite/routes";
import { summaryLine } from "@/lib/suite-api";
import { suite } from "@/lib/suite-app";

export const dynamic = "force-dynamic";
/** The one-line summary on the launcher's tile for this app. */
export const GET = suiteRoute(suite, { allow: ["kpi"] }, async ({ db }) => ({ line: await summaryLine(db) }));
