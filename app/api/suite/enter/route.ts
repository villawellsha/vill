import { enterRoute } from "@/lib/suite/routes";
import { suite } from "@/lib/suite-app";

export const dynamic = "force-dynamic";
// Every suite role may open this app (SPEC-07 section 5): Owner and Manager land on the dashboard, Staff on Use.
export const GET = enterRoute(suite, { home: (who) => (who.role === "staff" ? "/use" : "/dashboard"), loginPath: "/login" });
