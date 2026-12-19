import { createHash, timingSafeEqual } from "node:crypto";
import { privilegedSql } from "@/lib/db/privileged";
import { serverEnv } from "@/lib/env";
import { JOBS, runJobs } from "@/lib/cron/jobs";

/**
 * The one scheduled route (SPEC §8.3). Vercel Cron calls it with
 * `Authorization: Bearer $CRON_SECRET`; anything else is refused.
 */

const NO_STORE = { "Cache-Control": "no-store" };

function sameSecret(given: string, expected: string): boolean {
  // Hash both so the comparison takes the same time whatever the lengths.
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function GET(request: Request): Promise<Response> {
  const { cronSecret } = serverEnv();
  if (!cronSecret) {
    return Response.json({ ok: false, error: "not_configured" }, { status: 503, headers: NO_STORE });
  }
  const header = request.headers.get("authorization") ?? "";
  const given = header.startsWith("Bearer ") ? header.slice("Bearer ".length) : "";
  if (!given || !sameSecret(given, cronSecret)) {
    return Response.json({ ok: false, error: "unauthorized" }, { status: 401, headers: NO_STORE });
  }

  const result = await runJobs(JOBS, { now: new Date(), sql: () => privilegedSql() });
  return Response.json(result, { status: result.ok ? 200 : 500, headers: NO_STORE });
}
