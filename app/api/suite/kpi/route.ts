import { suite } from "@/lib/suite-app";
import { kpiRoute } from "@/lib/suite-routes";

export const dynamic = "force-dynamic";
export const GET = kpiRoute(suite);
