import { homeFor } from "@/lib/access";
import { enterRoute } from "@/lib/suite/routes";
import { suite } from "@/lib/suite-app";

export const dynamic = "force-dynamic";
// Opened by the browser from a launcher tile. All three roles have a place in the booking system (SPEC-07 section 5).
export const GET = enterRoute(suite, { home: (who) => homeFor(who.role), loginPath: "/admin/login" });
