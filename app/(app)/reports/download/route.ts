import { NextResponse, type NextRequest } from "next/server";
import { refusalTarget } from "@/lib/access";
import { currentAccess } from "@/lib/auth";
import { isMonth, manilaToday } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { audit } from "@/lib/db-core";
import { monthlyReport, reportCsv } from "@/lib/reports";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  // Checked here as well as in middleware.
  const access = await currentAccess();
  if (!access.allowed) return NextResponse.redirect(new URL(refusalTarget(access), request.url));

  const month = request.nextUrl.searchParams.get("month") ?? "";
  if (!isMonth(month)) return new NextResponse("Choose a month, for example ?month=2026-07.", { status: 400 });

  const db = await getDb();
  const rows = await monthlyReport(db, month, manilaToday());
  await audit(db, "export", "report", month, `Downloaded the attendance summary for ${month} (${rows.length} employees)`);

  return new NextResponse(reportCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="attendance-summary-${month}.csv"`,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
