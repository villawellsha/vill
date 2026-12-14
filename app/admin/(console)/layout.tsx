import type { Metadata } from "next";
import Link from "next/link";
import { requireSession } from "@/lib/auth";
import { logout } from "../login/actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { default: "Admin", template: "%s · Villa Wellsha admin" }, robots: { index: false, follow: false } };

const LINKS = [
  { href: "/admin", label: "Dashboard" },
  { href: "/admin/calendar", label: "Calendar" },
  { href: "/admin/bookings", label: "Bookings" },
  { href: "/admin/bookings/new", label: "New booking" },
  { href: "/admin/packages", label: "Packages" },
  { href: "/admin/settings", label: "Settings" },
];

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  await requireSession();
  return (
    <div className="admin min-h-dvh bg-background">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
          <Link href="/admin" className="display mr-2 text-xl">Villa Wellsha <span className="font-sans text-xs font-semibold uppercase tracking-widest text-muted-foreground">admin</span></Link>
          <nav aria-label="Admin" className="order-last -mx-1 flex w-full gap-1 overflow-x-auto md:order-none md:w-auto md:flex-1">
            {LINKS.map((link) => (
              <Link key={link.href} href={link.href} className="whitespace-nowrap rounded-md px-2.5 py-2 text-sm font-medium hover:bg-muted">{link.label}</Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <Link href="/" className="text-muted-foreground underline underline-offset-4">View site</Link>
            <form action={logout}><button type="submit" className="h-9 rounded-md border border-input px-3 font-medium hover:bg-muted">Log out</button></form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
    </div>
  );
}
