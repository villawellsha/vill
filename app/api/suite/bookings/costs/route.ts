import { suiteRoute } from "@/lib/suite/routes";
import { suite } from "@/lib/suite-app";
import { ENDPOINTS } from "@/lib/suite-endpoints";

export const dynamic = "force-dynamic";
export const GET = suiteRoute(suite, ENDPOINTS.bookingCosts, ENDPOINTS.bookingCosts.handler);
