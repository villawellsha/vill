import { badRequest } from "@/lib/suite/http";
import { suiteRoute } from "@/lib/suite/routes";
import { kpiAnswer } from "@/lib/suite-api";
import { suite } from "@/lib/suite-app";

export const dynamic = "force-dynamic";
/** SPEC-07 section 6.4: the dashboard pulls the week's booking figures. Numbers only. */
export const GET = suiteRoute(suite, { allow: ["kpi"] }, async ({ db, url }) => {
  return (await kpiAnswer(db, url.searchParams.get("week") ?? "")) ?? badRequest();
});
