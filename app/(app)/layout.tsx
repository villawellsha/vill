import Link from "next/link";
import { Nav } from "@/components/nav";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth";
import { BRAND } from "@/lib/brand";
import { logout } from "../login/actions";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const role = await requireSession();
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
            <Nav owner={role === "owner"} />
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            <span className="text-xs text-muted-foreground">{role === "owner" ? "Owner" : "Viewer (read only)"}</span>
            <form action={logout}>
              <Button type="submit" variant="outline" size="sm">
                Log out
              </Button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-[1400px] px-4 py-4 md:px-6 md:py-6">{children}</main>
    </div>
  );
}
