import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/auth-server";
import { countNewInquiries } from "@/lib/repo/inquiries";
import { logout } from "../login/actions";
import { AdminNav } from "./nav";

export const metadata: Metadata = {
  title: { default: "Admin", template: "%s · Villa Wellsha admin" },
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  const newInquiries = await countNewInquiries();
  return (
    <div className="flex min-h-screen flex-1 flex-col bg-muted/40 lg:flex-row">
      <a href="#admin-main" className="sr-only focus:not-sr-only focus:absolute focus:z-50 focus:bg-card focus:p-3">
        Skip to content
      </a>
      <aside className="border-b bg-card lg:sticky lg:top-0 lg:h-screen lg:w-60 lg:shrink-0 lg:border-r lg:border-b-0">
        <div className="flex items-center justify-between gap-3 px-4 py-3 lg:block lg:px-5 lg:py-5">
          <Link href="/admin" className="text-lg font-semibold">
            Villa Wellsha <span className="font-normal text-muted-foreground">admin</span>
          </Link>
          <form action={logout} className="lg:hidden">
            <button type="submit" className="min-h-11 px-2 text-sm text-muted-foreground underline underline-offset-4">
              Sign out
            </button>
          </form>
        </div>
        <AdminNav newInquiries={newInquiries} />
        <div className="hidden space-y-1 px-5 py-4 text-sm lg:block">
          <Link href="/" className="flex min-h-11 items-center text-muted-foreground hover:text-foreground">
            View website ↗
          </Link>
          <form action={logout}>
            <button type="submit" className="flex min-h-11 cursor-pointer items-center text-muted-foreground hover:text-foreground">
              Sign out
            </button>
          </form>
        </div>
      </aside>
      <main id="admin-main" className="min-w-0 flex-1 p-4 md:p-8">
        {children}
      </main>
    </div>
  );
}
