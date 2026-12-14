import { currentRole } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { templateCsv } from "@/lib/import";
import { loadDataset } from "@/lib/kpi/series";
import { addWeeks, isMonday, weekOfInstant } from "@/lib/kpi/weeks";

export const dynamic = "force-dynamic";

/** The CSV template: the header and one row per entered metric, values left empty. Owner only. */
export async function GET(request: Request) {
  if ((await currentRole()) !== "owner") return new Response("Owner only.", { status: 403, headers: { "Cache-Control": "no-store" } });
  const current = weekOfInstant();
  const asked = new URL(request.url).searchParams.get("week") ?? "";
  const week = isMonday(asked) && asked <= current ? asked : addWeeks(current, -1);
  const csv = templateCsv(await loadDataset(await getDb()), week);
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="kpi-template-${week}.csv"`,
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
    },
  });
}
