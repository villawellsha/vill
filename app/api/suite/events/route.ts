import { eventsRoute } from "@/lib/suite/routes";
import { suite } from "@/lib/suite-app";

// The dashboard pulls; nothing pushes to it (SPEC-07 section 6.4). The route
// exists so a neighbour's "Send test" (the built-in suite.test event) is accepted.
export const dynamic = "force-dynamic";
export const POST = eventsRoute(suite, { allow: [], handlers: {} });
