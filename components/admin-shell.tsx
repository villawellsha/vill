import Link from "next/link";
import { logout } from "@/app/admin/login/actions";
import { ROLE_LABEL } from "@/lib/access";
import type { User } from "@/lib/auth";
import { cn } from "@/lib/utils";

type NavLink = { href: string; label: string };

/** The links a role may use (SPEC-07 section 5). Middleware and every page enforce the same table. */
export function navFor(user: User, newEnquiries: number): NavLink[] {
  if (user.role === "staff") return [{ href: "/admin/today", label: "Today and tomorrow" }];
  const links: NavLink[] = [
    { href: "/admin", label: "Dashboard" },
    { href: "/admin/calendar", label: "Calendar" },
    { href: "/admin/bookings", label: "Bookings" },
    { href: "/admin/bookings/new", label: "New booking" },
    { href: "/admin/enquiries", label: newEnquiries > 0 ? `Enquiries (${newEnquiries})` : "Enquiries" },
  ];
  if (user.role === "owner") {
    links.push({ href: "/admin/packages", label: "Packages" }, { href: "/admin/settings", label: "Settings" }, { href: "/integration", label: "Integration" });
  }
  return links;
}

/** The staff console's frame: header, navigation by role and, while any event has failed, the red banner. */
export function AdminShell({
  user, newEnquiries, failedEvents, launcher, children,
}: {
  user: User;
  newEnquiries: number;
  /** Events that could not be delivered to a neighbour (SPEC-07 section 4.4). */
  failedEvents: number;
  /** Address of the suite launcher, when there is one. */
  launcher: string | null;
  children: React.ReactNode;
}) {
  const home = user.role === "staff" ? "/admin/today" : "/admin";
  return (
    <div className="admin min-h-dvh bg-background">
      {failedEvents > 0 && user.role !== "staff" && (
        <div role="alert" className="bg-bad px-4 py-2 text-center text-sm font-medium text-white">
          {failedEvents} {failedEvents === 1 ? "update" : "updates"} could not be delivered to another system.{" "}
          {user.role === "owner" ? (
            <Link href="/integration" className="font-semibold underline underline-offset-4">See what failed and retry</Link>
          ) : (
            <span>Please tell the owner.</span>
          )}
        </div>
      )}
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2">
          <Link href={home} className="display mr-2 text-xl">Villa Wellsha <span className="font-sans text-xs font-semibold uppercase tracking-widest text-muted-foreground">admin</span></Link>
          <nav aria-label="Admin" className="order-last -mx-1 flex w-full gap-1 overflow-x-auto md:order-none md:w-auto md:flex-1">
            {navFor(user, newEnquiries).map((link) => (
              <Link key={link.href} href={link.href} className="whitespace-nowrap rounded-md px-2.5 py-2 text-sm font-medium hover:bg-muted">{link.label}</Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            {user.via === "suite" && (
              <span className="text-muted-foreground" data-testid="signed-in-as">{user.name} <span className={cn("rounded bg-muted px-1.5 py-0.5 text-xs font-semibold text-foreground")}>{ROLE_LABEL[user.role]}</span></span>
            )}
            {launcher && <a href={launcher} className="text-muted-foreground underline underline-offset-4">All systems</a>}
            <Link href="/" className="text-muted-foreground underline underline-offset-4">View site</Link>
            <form action={logout}><button type="submit" className="h-9 rounded-md border border-input px-3 font-medium hover:bg-muted">Log out</button></form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6">{children}</main>
    </div>
  );
}
