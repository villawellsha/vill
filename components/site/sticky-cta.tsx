"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** Mobile-only bar that keeps "Check your date" one thumb-tap away. */
export function StickyCta() {
  const pathname = usePathname();
  if (pathname.startsWith("/book") || pathname.startsWith("/confirmation")) return null;
  return (
    <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-background/95 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur md:hidden">
      <Link
        href="/book"
        className="flex min-h-12 w-full items-center justify-center rounded-md bg-accent text-lg font-semibold text-accent-foreground"
      >
        Check your date
      </Link>
    </div>
  );
}
