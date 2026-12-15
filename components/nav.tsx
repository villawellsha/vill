"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/dashboard", label: "Dashboard" },
  { href: "/employees", label: "Employees" },
  { href: "/attendance", label: "Attendance" },
  { href: "/leave", label: "Leave" },
  { href: "/reports", label: "Reports" },
  { href: "/settings", label: "Settings" },
];

const INTEGRATION = { href: "/integration", label: "Integration" };

/** `showIntegration`: the status page is listed only once this app is linked to the others (SPEC-07). */
export function Nav({ showIntegration = false }: { showIntegration?: boolean }) {
  const pathname = usePathname();
  const links = showIntegration ? [...LINKS, INTEGRATION] : LINKS;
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
