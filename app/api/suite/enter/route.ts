import { homeFor } from "@/lib/roles";
import { suite } from "@/lib/suite-app";
import { enterRoute } from "@/lib/suite/routes";

export const dynamic = "force-dynamic";
// Opened from a launcher tile. Owner and Manager get this app's own suite
// session cookie; Staff has no access to the shop admin and goes back.
export const GET = enterRoute(suite, {
  home: (who) => homeFor(who.role === "owner" ? "owner" : "manager"),
  loginPath: "/admin/login",
  allowRole: (role) => role !== "staff",
});
