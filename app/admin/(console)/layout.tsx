import type { Metadata } from "next";
import Link from "next/link";
import { AdminNav } from "@/components/admin-nav";
import { Button } from "@/components/ui/button";
import { requireSession } from "@/lib/auth";
import { brand } from "@/lib/brand";
import { logout } from "../login/actions";

export const metadata: Metadata = { title: { default: "Admin", template: `%s · ${brand.name} admin` }, robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireSession();
  return (
    <div className="min-h-screen bg-[#f4f2ee] text-[0.9375rem]">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
          <Link href="/admin" className="mr-2 font-semibold">
            {brand.name} <span className="font-normal text-muted-foreground">admin</span>
          </Link>
          <div className="order-last w-full min-w-0 sm:order-none sm:w-auto sm:flex-1">
            <AdminNav />
          </div>
          <div className="ml-auto flex items-center gap-2">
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
