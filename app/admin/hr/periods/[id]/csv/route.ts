import type { NextRequest } from "next/server";
import { decideAccess } from "@/lib/auth/access";
import { getViewer } from "@/lib/auth/session";
import { hrPowers } from "@/lib/hr/access";
import { payrollCsv, payrollFileName } from "@/lib/hr/payroll-export";
import { isUuid } from "@/lib/inventory/ids";
import { createClient } from "@/lib/supabase/server";

const plain = (status: number, message: string) =>
  new Response(message, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" } });

/**
 * The payroll-ready export of one locked pay period (rule 68), as a CSV file.
 * The database function refuses anyone who is not payroll or the admin,
 * whatever this route decides, and writes the audit row for the download
 * (rule 69). The file is never cached and nothing is logged.
 */
export async function GET(_request: NextRequest, context: RouteContext<"/admin/hr/periods/[id]/csv">) {
  const { id } = await context.params;
  if (!isUuid(id)) return plain(404, "There is no such pay period.");
  const viewer = await getViewer();
  const decision = decideAccess("/admin/hr", viewer);
  if (decision === "sign-in") return plain(401, "Sign in first.");
  if (decision !== "allow" || !viewer || !hrPowers(viewer).payroll) return plain(403, "Only payroll or the admin downloads the payroll export.");

  const supabase = await createClient();
  const { data: rows, error } = await supabase.rpc("payroll_export", { p_period_id: id });
  if (error || !rows) return plain(error?.code === "P0002" ? 404 : 409, "The export could not be made. It exists once the pay period is locked.");
  if (rows.length === 0) return plain(409, "This pay period has no payroll inputs.");

  // The byte order mark lets a spreadsheet read accented names.
  return new Response(`\uFEFF${payrollCsv(rows)}`, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${payrollFileName(rows[0].start_date, rows[0].end_date)}"`,
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
