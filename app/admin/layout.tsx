import type { Metadata } from "next";
import { Suspense } from "react";
import { AreaNav, type AreaLink } from "@/components/area-nav";
import { decideAccess } from "@/lib/auth/access";
import { getViewer } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Back office" };

const LINKS: AreaLink[] = [
  { href: "/admin", label: "Overview" },
  { href: "/admin/inventory", label: "Inventory" },
  { href: "/admin/leads", label: "Leads" },
  { href: "/admin/bookings", label: "Applications and holds" },
  { href: "/admin/check-in", label: "Check-in" },
  { href: "/admin/checklists", label: "Checklists" },
  { href: "/admin/maintenance", label: "Maintenance" },
  { href: "/admin/leases", label: "Leases" },
  { href: "/admin/finance", label: "Finance" },
  { href: "/admin/reports", label: "Reports" },
  { href: "/admin/kpi", label: "KPI" },
  { href: "/admin/users", label: "Users and roles" },
  { href: "/admin/settings", label: "Settings" },
  { href: "/admin/hr", label: "HR" },
];

/** Shows only the links this role can open. Each page checks access itself as well. */
async function AdminNav() {
  const viewer = await getViewer();
  const links = LINKS.filter((link) => decideAccess(link.href, viewer) === "allow");
  return <AreaNav label="Back office" links={links} />;
}

export default function AdminLayout({ children }: LayoutProps<"/admin">) {
  return (
    <>
      <Suspense fallback={<div className="mb-6 min-h-11 border-b border-line pb-2" />}>
        <AdminNav />
      </Suspense>
      {children}
    </>
  );
}
