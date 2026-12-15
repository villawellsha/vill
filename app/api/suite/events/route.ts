import { eventsRoute } from "@/lib/suite/routes";
import { suite } from "@/lib/suite-app";

export const dynamic = "force-dynamic";
// The booking system receives no events from its neighbours; only the status page's "Send test".
export const POST = eventsRoute(suite, { allow: [], handlers: {} });
