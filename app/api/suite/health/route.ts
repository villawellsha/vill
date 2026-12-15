import pkg from "@/package.json";
import { readSuiteConfig } from "@/lib/suite/config";
import { guardSuiteRequest } from "@/lib/suite/guard";
import { manilaIso, suiteJson } from "@/lib/suite/http";
import { SUITE_APPS } from "@/lib/suite/types";

/**
 * SPEC-07 section 4.5: any suite app may ask, with a signed request, whether
 * the website is up. The other apps' status pages use it. Nothing is read or
 * stored, and an unsigned request gets 401 and nothing else.
 */
export async function GET(request: Request): Promise<Response> {
  const guard = await guardSuiteRequest(request, { allow: SUITE_APPS }, { config: readSuiteConfig("site") });
  if (!guard.ok) return guard.response;
  return suiteJson(200, { app: "site", version: pkg.version, time: manilaIso(new Date()) });
}
