"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/", label: "Dashboard", owner: false },
  { href: "/review", label: "Review", owner: false },
  { href: "/entry", label: "Enter week", owner: true },
  { href: "/metrics", label: "Metrics", owner: true },
  { href: "/integration", label: "Integration", owner: true, suite: true },
];

/** Links a viewer cannot use are not shown; the suite's status page only when a suite setting exists. */
export function Nav({ owner, suite = false }: { owner: boolean; suite?: boolean }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Sections" className="min-w-0">
      <ul className="flex gap-1 overflow-x-auto">
        {LINKS.filter((link) => (owner || !link.owner) && (suite || !("suite" in link))).map((link) => {
          const active = pathname === link.href;
          return (
            <li key={link.href}>
              <Link
                href={link.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-9 items-center whitespace-nowrap rounded-md px-3 text-sm font-medium transition-colors",
                  active ? "bg-secondary text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                {link.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
