import type { Metadata } from "next";
import Link from "next/link";
import { AdminNav } from "@/components/admin-nav";
import { Button } from "@/components/ui/button";
import { requireArea } from "@/lib/auth";
import { brand } from "@/lib/brand";
import { homeFor, ROLE_LABEL } from "@/lib/roles";
import { suite } from "@/lib/suite-app";
import { shopRuntime } from "@/lib/suite-core";
import { launcherUrl } from "@/lib/suite/session";
import { logout } from "../login/actions";

export const metadata: Metadata = { title: { default: "Admin", template: `%s · ${brand.name} admin` }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  // Any admin role may see the frame; each page then checks its own area.
  const viewer = await requireArea("orders");
  const failed = await suite.failedEvents();
  const launcher = viewer.via === "suite" ? launcherUrl(shopRuntime()) : null;
  return (
    <div className="min-h-screen bg-[#f4f2ee] text-[0.9375rem]">
      {failed > 0 && (
        // SPEC-07 4.4: shown on every admin page while any event has failed for good.
        <div role="alert" data-failed-banner className="bg-red-700 px-4 py-2 text-center text-sm font-medium text-white">
          {failed === 1 ? "1 update could not be delivered to another Villa Wellsha system." : `${failed} updates could not be delivered to another Villa Wellsha system.`}{" "}
          {viewer.role === "owner" ? (
            <Link href="/admin/integration" className="underline underline-offset-4">
              See what failed and retry
            </Link>
          ) : (
            "Please tell the Owner."
          )}
        </div>
      )}
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
          <Link href={homeFor(viewer.role)} className="mr-2 font-semibold">
            {brand.name} <span className="font-normal text-muted-foreground">admin</span>
          </Link>
          <div className="order-last w-full min-w-0 sm:order-none sm:w-auto sm:flex-1">
            <AdminNav role={viewer.role} />
          </div>
          <div className="ml-auto flex items-center gap-2">
            {viewer.name && (
              <span className="hidden text-sm text-muted-foreground md:inline" data-viewer>
                {viewer.name} · {ROLE_LABEL[viewer.role]}
              </span>
            )}
            {launcher && (
              <a href={launcher} className="inline-flex h-9 items-center px-2 text-sm underline underline-offset-4">
                All systems
              </a>
            )}
            <Link href="/" className="inline-flex h-9 items-center px-2 text-sm underline underline-offset-4">
              View store
            </Link>
            <form action={logout}>
              <Button type="submit" variant="outline" size="sm">
                Log out
              </Button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
