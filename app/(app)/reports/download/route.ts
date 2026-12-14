import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { manilaToday } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { REPORTS, reportCsv } from "@/lib/reports";

export const dynamic = "force-dynamic";

const HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };

export async function GET(request: NextRequest) {
  // Checked here as well as in middleware: reports carry costs, so owner only.
  const actor = await getSession();
  if (!actor) return NextResponse.redirect(new URL("/login", request.url));
  if (actor.role !== "owner") return new NextResponse("Only the owner can download reports.", { status: 403, headers: HEADERS });

  const key = request.nextUrl.searchParams.get("report") ?? "";
  if (!REPORTS.some((r) => r.key === key)) return new NextResponse("There is no report with that name.", { status: 400, headers: HEADERS });

  // reportCsv refuses a non-owner again underneath.
  const file = await reportCsv(await getDb(), actor, key, manilaToday());
  return new NextResponse(file.csv, {
    headers: { ...HEADERS, "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${file.filename}"` },
  });
}
