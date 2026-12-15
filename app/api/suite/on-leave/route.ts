import { suite } from "@/lib/suite-app";
import { onLeaveRoute } from "@/lib/suite-endpoints";

export const dynamic = "force-dynamic";
export const GET = onLeaveRoute(suite);
