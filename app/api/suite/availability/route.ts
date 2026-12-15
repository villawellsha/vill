import { badRequest } from "@/lib/suite/http";
import { suiteRoute } from "@/lib/suite/routes";
import { availabilityAnswer, publicBase } from "@/lib/suite-api";
import { suite } from "@/lib/suite-app";

export const dynamic = "force-dynamic";
/** SPEC-07 section 6.1: the website's "Check your date", always asked live. */
export const GET = suiteRoute(suite, { allow: ["site"] }, async ({ db, url, request }) => {
  return (await availabilityAnswer(db, url.searchParams.get("date") ?? "", publicBase(request.url))) ?? badRequest();
});
