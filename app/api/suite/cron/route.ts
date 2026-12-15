import { getDb } from "@/lib/db";
import { runScheduledPull } from "@/lib/pull";
import { cronRoute } from "@/lib/suite/routes";
import { suite } from "@/lib/suite-app";

// Vercel Cron (Authorization: Bearer $CRON_SECRET) or a signed suite request.
// Plain: a delivery run. With ?job=pull: also the weekly pull of the week just
// ended, asking only the source apps that have not answered for it yet.
export const dynamic = "force-dynamic";
export const GET = cronRoute(suite, { jobs: { pull: async () => runScheduledPull(await getDb(), suite) } });
