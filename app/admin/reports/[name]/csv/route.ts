import type { NextRequest } from "next/server";
import { decideAccess } from "@/lib/auth/access";
import { getViewer } from "@/lib/auth/session";
import { manilaDate } from "@/lib/dates";
import { isReportName, readFilters, reportCsv, reportFileName, REPORTS, runReport } from "@/lib/kpi/reports";
import { createClient } from "@/lib/supabase/server";

const plain = (status: number, message: string) => new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

/**
 * A report as a CSV file (SPEC §6.3). The same function as the screen makes
 * the rows (rule 70); the database refuses anyone who is not office staff,
 * whatever this route decides. The file is never cached and nothing is logged.
 */
export async function GET(request: NextRequest, context: RouteContext<"/admin/reports/[name]/csv">) {
  const { name } = await context.params;
  if (!isReportName(name)) return plain(404, "There is no such report.");
  const viewer = await getViewer();
  const decision = decideAccess("/admin/reports", viewer);
  if (decision === "sign-in") return plain(401, "Sign in first.");
  if (decision !== "allow") return plain(403, "Your role does not allow this.");

  const today = manilaDate(new Date());
  const definition = REPORTS[name];
  const filters = readFilters(Object.fromEntries(request.nextUrl.searchParams), today);
  const rows = await runReport(await createClient(), name, filters);
  if (rows === null) return plain(500, "The report could not be made. Try again.");

  // The byte order mark lets a spreadsheet read the accents and the peso sign.
  return new Response(`\uFEFF${reportCsv(definition, rows)}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${reportFileName(definition, filters, today)}"`,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
