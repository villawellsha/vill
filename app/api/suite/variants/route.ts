import { suite } from "@/lib/suite-app";
import { variantsRoute } from "@/lib/suite-routes";

export const dynamic = "force-dynamic";
export const GET = variantsRoute(suite);
