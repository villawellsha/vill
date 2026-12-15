import { ENTER_OPTIONS } from "@/lib/access";
import { enterRoute } from "@/lib/suite/routes";
import { suite } from "@/lib/suite-app";

export const dynamic = "force-dynamic";
// Opened from a launcher tile with a one-time token. Only the Owner role gets a session here.
export const GET = enterRoute(suite, ENTER_OPTIONS);
