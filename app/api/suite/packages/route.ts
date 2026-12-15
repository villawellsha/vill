import { suiteRoute } from "@/lib/suite/routes";
import { packagesAnswer, publicBase } from "@/lib/suite-api";
import { suite } from "@/lib/suite-app";

export const dynamic = "force-dynamic";
/** SPEC-07 section 6.1: the website fills its packages section from this. */
export const GET = suiteRoute(suite, { allow: ["site"] }, ({ db, request }) => packagesAnswer(db, publicBase(request.url)));
