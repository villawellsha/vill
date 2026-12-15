import Link from "next/link";
import { Nav } from "@/components/nav";
import { Button } from "@/components/ui/button";
import { launcherLink } from "@/lib/access";
import { requireSession } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getSetting } from "@/lib/db-core";
import { authConfig } from "@/lib/session";
import { suite } from "@/lib/suite-app";
import { logout } from "../login/actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  await requireSession();
  const company = await getSetting(await getDb(), "company_name", "Your Company");
  const config = authConfig();
  // Suite links (SPEC-07). Both read this app's own database and settings only: no request leaves the server here.
  const failedEvents = await suite.failedEvents();
  const suiteConfig = suite.runtime().config;
  const linked = suiteConfig.secret !== null || Object.values(suiteConfig.urls).some((url) => url !== null);
  const launcher = launcherLink();
  return (
    <div className="min-h-dvh md:grid md:grid-cols-[13.5rem_1fr]">
      <aside className="border-b border-border bg-card md:sticky md:top-0 md:flex md:h-dvh md:flex-col md:border-b-0 md:border-r">
        <div className="flex items-center justify-between gap-3 px-4 py-3 md:block md:px-5 md:py-5">
          <div className="min-w-0">
            <p className="truncate font-semibold">{company}</p>
            <p className="text-xs text-muted-foreground">HR system</p>
          </div>
          <form action={logout} className="md:hidden">
            <Button type="submit" variant="outline" size="sm">
              Log out
            </Button>
          </form>
        </div>
        <Nav showIntegration={linked || failedEvents > 0} />
        {launcher && (
          <p className="px-4 pb-2 text-sm md:px-5 md:pt-3">
            <a href={launcher} className="text-primary underline underline-offset-4 hover:no-underline">
              All apps
            </a>
          </p>
        )}
        <form action={logout} className="mt-auto hidden p-3 md:block">
          <Button type="submit" variant="outline" size="sm" className="w-full">
            Log out
          </Button>
        </form>
      </aside>
      <div className="min-w-0">
        {config.ready && config.usingDefaults && (
          <p role="alert" className="border-b border-amber-400 bg-amber-50 px-4 py-2 text-sm text-amber-900">
            <strong>Development mode:</strong> default password and session secret in use. Set <code>ADMIN_PASSWORD</code> and{" "}
            <code>SESSION_SECRET</code> before real use.
          </p>
        )}
        {failedEvents > 0 && (
          <p role="alert" className="border-b border-red-300 bg-red-50 px-4 py-2 text-sm text-red-900">
            <strong>{failedEvents === 1 ? "1 message to another app could not be delivered." : `${failedEvents} messages to other apps could not be delivered.`}</strong>{" "}
            <Link href="/integration" className="underline underline-offset-4 hover:no-underline">
              See what failed and retry
            </Link>
          </p>
        )}
        <main className="mx-auto w-full max-w-7xl p-4 md:p-6">{children}</main>
      </div>
    </div>
  );
}
