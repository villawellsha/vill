import Link from "next/link";
import { Nav } from "@/components/nav";
import { Button } from "@/components/ui/button";
import { currentSuiteSession, requireSession } from "@/lib/auth";
import { BRAND } from "@/lib/brand";
import { suite } from "@/lib/suite-app";
import { logout } from "../login/actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const role = await requireSession();
  const viaSuite = await currentSuiteSession();
  // SPEC-07 section 4.4: a red banner while any event to another system has failed.
  const failed = role === "owner" ? await suite.failedEvents() : 0;
  // A stand-alone dashboard keeps its original navigation: the status page is linked once any suite setting exists.
  const config = suite.runtime().config;
  const suiteConfigured = config.secretProblem !== "unset" || Object.values(config.urls).some((url) => url !== null);
  return (
    <div className="min-h-dvh">
      <header className="no-print sticky top-0 z-30 border-b border-border bg-background/85 backdrop-blur">
        <div className="mx-auto flex w-full max-w-[1400px] flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 md:px-6">
          <Link href="/" className="mr-1 flex shrink-0 items-center gap-2 text-sm font-semibold">
            <span aria-hidden className="grid size-6 place-items-center rounded-md border border-border-strong bg-card-raised text-[0.625rem] font-bold tracking-tight text-data">
              VW
            </span>
            {BRAND.short}
          </Link>
          <div className="order-last w-full min-w-0 sm:order-none sm:w-auto">
            <Nav owner={role === "owner"} suite={suiteConfigured} />
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {viaSuite && (
              <a href="/suite" className="flex h-9 items-center rounded-md px-2 text-sm text-primary underline underline-offset-4 hover:no-underline">
                All apps
              </a>
            )}
            <span className="max-w-40 truncate text-xs text-muted-foreground">{role === "owner" ? "Owner" : "Viewer (read only)"}</span>
            <form action={logout}>
              <Button type="submit" variant="outline" size="sm">
                Log out
              </Button>
            </form>
          </div>
        </div>
        {failed > 0 && (
          <div role="alert" className="border-t border-bad/50 bg-bad text-destructive-foreground">
            <p className="mx-auto w-full max-w-[1400px] px-4 py-1.5 text-sm font-semibold md:px-6">
              <span aria-hidden className="mr-1.5">
                ▲
              </span>
              {failed} {failed === 1 ? "message" : "messages"} to another system could not be delivered.{" "}
              <Link href="/integration" className="underline underline-offset-4 hover:no-underline">
                See what failed and retry
              </Link>
            </p>
          </div>
        )}
      </header>
      <main className="mx-auto w-full max-w-[1400px] px-4 py-4 md:px-6 md:py-6">{children}</main>
    </div>
  );
}
