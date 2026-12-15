"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { roleMay, type AdminRole } from "@/lib/roles";
import { cn } from "@/lib/utils";

const LINKS = [
  { href: "/admin", label: "Dashboard", area: "owner" },
  { href: "/admin/orders", label: "Orders", area: "orders" },
  { href: "/admin/products", label: "Products", area: "owner" },
  { href: "/admin/settings", label: "Settings", area: "owner" },
  { href: "/admin/integration", label: "Integration", area: "owner" },
] as const;

/** A Manager sees only the order screens (the server enforces it; this just hides the links). */
export function AdminNav({ role }: { role: AdminRole }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Admin" className="no-scrollbar flex gap-1 overflow-x-auto">
      {LINKS.filter((link) => roleMay(role, link.area)).map((link) => {
        const active = link.href === "/admin" ? pathname === "/admin" : pathname.startsWith(link.href);
        return (
          <Link
            key={link.href}
            href={link.href}
            aria-current={active ? "page" : undefined}
            className={cn("inline-flex h-10 shrink-0 items-center rounded-md px-3 text-sm font-medium", active ? "bg-secondary text-secondary-foreground" : "hover:bg-muted")}
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
