import { suite } from "@/lib/suite-app";
import { kpiRoute } from "@/lib/suite-endpoints";

export const dynamic = "force-dynamic";
export const GET = kpiRoute(suite);
