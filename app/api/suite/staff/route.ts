import { suite } from "@/lib/suite-app";
import { staffRoute } from "@/lib/suite-endpoints";

export const dynamic = "force-dynamic";
export const GET = staffRoute(suite);
