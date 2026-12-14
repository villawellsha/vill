import { Nav } from "@/components/nav";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth";
import { APP_NAME, BRAND } from "@/lib/brand";
import { authConfig } from "@/lib/session";
import { logout } from "../login/actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireSession();
  const config = authConfig();
  const who = (
    <p className="min-w-0 text-sm">
      <span className="block truncate font-medium" data-testid="who">{actor.name}</span>
      <Badge tone={actor.role === "owner" ? "blue" : "grey"}>{actor.role === "owner" ? "Owner" : "Staff"}</Badge>
    </p>
  );
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[13.5rem_1fr]">
      <aside className="border-b border-border bg-card md:sticky md:top-0 md:flex md:h-dvh md:flex-col md:border-b-0 md:border-r">
        <div className="flex items-center justify-between gap-3 px-4 py-3 md:block md:px-5 md:py-5">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold md:whitespace-normal">{BRAND}</p>
            <p className="text-xs text-muted-foreground">{APP_NAME}</p>
          </div>
          <div className="flex shrink-0 items-center gap-2 md:hidden">
            <p className="max-w-24 truncate text-right text-xs">
              {actor.name}
              <span className="block text-muted-foreground">{actor.role === "owner" ? "Owner" : "Staff"}</span>
            </p>
            <form action={logout}>
              <Button type="submit" variant="outline" size="sm">
                Log out
              </Button>
            </form>
          </div>
        </div>
        <Nav role={actor.role} />
        <div className="mt-auto hidden space-y-3 border-t border-border p-3 md:block">
          {who}
          <form action={logout}>
            <Button type="submit" variant="outline" size="sm" className="w-full">
              Log out
            </Button>
          </form>
        </div>
      </aside>
      <div className="min-w-0">
        {config.ready && config.usingDefaults && (
          <p role="alert" className="border-b border-amber-400 bg-amber-50 px-4 py-2 text-sm text-amber-900">
            <strong>Development mode:</strong> default passwords and session secret in use. Set <code>OWNER_PASSWORD</code>,{" "}
            <code>STAFF_PASSWORD</code> and <code>SESSION_SECRET</code> before real use.
          </p>
        )}
        <main className="mx-auto w-full max-w-7xl p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
