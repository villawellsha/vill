"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Role } from "@/lib/types";
import { cn } from "@/lib/utils";

const OWNER_LINKS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/items", label: "Items" },
  { href: "/receive", label: "Receive" },
  { href: "/use", label: "Use" },
  { href: "/count", label: "Count" },
  { href: "/movements", label: "Movements" },
  { href: "/reports", label: "Reports" },
  { href: "/settings", label: "Settings" },
  { href: "/debug", label: "Ledger check" },
];
const STAFF_LINKS = [
  { href: "/use", label: "Use" },
  { href: "/receive", label: "Receive" },
  { href: "/count", label: "Count" },
  { href: "/items", label: "Items" },
  { href: "/movements", label: "Movements" },
];

/**
 * Only the links the signed-in role can use. `hide` removes owner links this
 * person may not open (the suite Manager); `extra` adds the suite pages when
 * those links are switched on.
 */
export function Nav({ role, hide = [], extra = [] }: { role: Role; hide?: string[]; extra?: { href: string; label: string }[] }) {
  const pathname = usePathname();
  const links = role === "owner" ? [...OWNER_LINKS.filter((link) => !hide.includes(link.href)), ...extra] : STAFF_LINKS;
  return (
    <nav aria-label="Sections">
      <ul className="flex gap-1 overflow-x-auto px-2 pb-2 md:flex-col md:overflow-visible md:px-3 md:pb-0">
        {links.map((link) => {
          const active = pathname === link.href || pathname.startsWith(`${link.href}/`);
          return (
            <li key={link.href}>
              <Link
                href={link.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-10 items-center whitespace-nowrap rounded-md px-3 text-sm font-medium",
                  active ? "bg-primary text-primary-foreground" : "text-foreground hover:bg-muted",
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
