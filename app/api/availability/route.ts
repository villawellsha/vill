import { NextResponse, type NextRequest } from "next/server";
import { monthAvailability } from "@/lib/availability";
import { isMonth, manilaToday } from "@/lib/dates";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

/** The booking form's calendar: one package, one month, each date's slots as free or taken. */
export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("package") ?? "";
  const month = request.nextUrl.searchParams.get("month") ?? "";
  if (!isMonth(month) || !/^[a-z0-9_-]{1,40}$/i.test(code)) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const db = await getDb();
  const pkg = await db.get<{ id: number }>("select id from packages where code = $1 and active = 1", [code]);
  if (!pkg) return NextResponse.json({ month, days: [] }, { headers: { "Cache-Control": "no-store" } });
  const days = await monthAvailability(db, month, { today: manilaToday(), packageId: pkg.id });
  return NextResponse.json(
    {
      month,
      days: [...days.values()].map((d) => ({
        date: d.date,
        state: d.state,
        slots: (d.packages[0]?.slots ?? []).map((s) => ({ id: s.slot.id, available: s.available })),
      })),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
