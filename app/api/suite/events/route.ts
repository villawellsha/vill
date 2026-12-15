import { eventsRoute } from "@/lib/suite/routes";
import { suite } from "@/lib/suite-app";

export const dynamic = "force-dynamic";
// The HR system receives no events from the other apps: only the status page's "Send test".
export const POST = eventsRoute(suite, { allow: [], handlers: {} });
