import { enterRoute } from "@/lib/suite/routes";
import { suite } from "@/lib/suite-app";
import { kpiRoleFor } from "@/lib/suite-access";

// The launcher lives in this app, so its tile for the dashboard is a plain
// link. This route is still here because every suite app has one (SUITE-CONTRACT).
export const dynamic = "force-dynamic";
export const GET = enterRoute(suite, { home: "/", loginPath: "/login", allowRole: (role) => kpiRoleFor(role) !== null });
