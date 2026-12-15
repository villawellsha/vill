import { eventsRoute } from "@/lib/suite/routes";
import { suite } from "@/lib/suite-app";
import { handlers } from "@/lib/suite-handlers";

export const dynamic = "force-dynamic";
// Booking events from book, order events from shop (SPEC-07 6.2 and 6.3).
export const POST = eventsRoute(suite, { allow: ["book", "shop"], handlers });
