import { healthRoute } from "@/lib/suite/routes";
import { suite } from "@/lib/suite-app";

export const dynamic = "force-dynamic";
export const GET = healthRoute(suite);
