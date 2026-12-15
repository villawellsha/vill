import { NextResponse } from "next/server";
import { openTile } from "@/lib/launcher";
import { suite } from "@/lib/suite-app";
import { readSuiteSession } from "@/lib/suite/next";

export const dynamic = "force-dynamic";

// A launcher tile leads here. The 60-second, single-use enter token is made
// now, on the tap, never when the launcher page was drawn. The suite session
// and the role table are checked here as well as on the page.
export async function GET(request: Request, { params }: { params: Promise<{ app: string }> }) {
  const { app } = await params;
  const location = await openTile(suite, await readSuiteSession(suite), app);
  const response = NextResponse.redirect(new URL(location, request.url), 303);
  response.headers.set("Cache-Control", "no-store");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}
