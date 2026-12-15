import { suite } from "@/lib/suite-app";
import { summaryRoute } from "@/lib/suite-routes";

export const dynamic = "force-dynamic";
export const GET = summaryRoute(suite);
