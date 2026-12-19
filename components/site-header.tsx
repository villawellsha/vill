import Link from "next/link";
import { Suspense } from "react";
import { signOutAction } from "@/lib/auth/actions";
import { decideAccess } from "@/lib/auth/access";
import { getViewer } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

const linkClass = "inline-flex min-h-11 items-center text-sm font-medium text-ink hover:text-brand";

/** Links depend on who is signed in, so they stream in after the static shell. */
async function AccountLinks() {
  const viewer = await getViewer();
  if (!viewer) {
    return (
      <>
        <Link href="/sign-in" className={linkClass}>
          Sign in
        </Link>
        <Link href="/sign-up" className={linkClass}>
          Create account
        </Link>
      </>
    );
  }
  const can = (path: string) => decideAccess(path, viewer) === "allow";
  const supabase = await createClient();
  const { count } = await supabase
    .from("notifications")
    .select("id", { count: "exact", head: true })
    .eq("user_id", viewer.id)
    .is("read_at", null);
  const unread = count ?? 0;
  return (
    <>
      <Link href="/favorites" className={linkClass}>
        Saved places
      </Link>
      <Link href="/account" className={linkClass}>
        My account
      </Link>
      {can("/admin") ? (
        <Link href="/admin" className={linkClass}>
          Back office
        </Link>
      ) : null}
      {can("/staff") ? (
        <Link href="/staff" className={linkClass}>
          Staff
        </Link>
      ) : null}
      {can("/admin/hr") ? (
        <Link href="/admin/hr" className={linkClass}>
          HR
        </Link>
      ) : null}
      <Link href="/notifications" className={linkClass}>
        Notifications
        {unread > 0 ? (
          <span className="ml-1 rounded-full bg-brand px-2 py-0.5 text-xs text-white">
            {unread > 99 ? "99+" : unread}
            <span className="sr-only"> unread</span>
          </span>
        ) : null}
      </Link>
      <form action={signOutAction}>
        <button type="submit" className={`${linkClass} cursor-pointer`}>
          Sign out
        </button>
      </form>
    </>
  );
}

export function SiteHeader() {
  return (
    <header className="border-b border-line bg-paper">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-1 px-4 py-2">
        <Link href="/" className="inline-flex min-h-11 items-center text-lg font-semibold tracking-tight text-brand">
          Triple R Rentals
        </Link>
        <nav aria-label="Main" className="flex flex-wrap items-center gap-x-5">
          <Link href="/search" className={linkClass}>
            Find a place
          </Link>
          <Suspense fallback={null}>
            <AccountLinks />
          </Suspense>
        </nav>
      </div>
    </header>
  );
}
