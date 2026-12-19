import { AreaNav, type AreaLink } from "@/components/area-nav";
import { decideAccess, type Viewer } from "@/lib/auth/access";

const LINKS: AreaLink[] = [
  { href: "/admin/kpi", label: "Overview" },
  { href: "/admin/kpi/occupancy", label: "Occupancy" },
  { href: "/admin/kpi/revenue", label: "Revenue and collections" },
  { href: "/admin/kpi/expenses", label: "Expenses and NOI" },
  { href: "/admin/kpi/leads", label: "Leads funnel" },
  { href: "/admin/kpi/maintenance", label: "Maintenance" },
  { href: "/admin/kpi/hr", label: "HR" },
  { href: "/admin/kpi/alerts", label: "Alerts" },
  { href: "/admin/kpi/definitions", label: "Definitions" },
  { href: "/admin/kpi/targets", label: "Targets" },
  { href: "/admin/kpi/settings", label: "Settings and notes" },
];

/** The KPI pages this person can open (rule 81). */
export function KpiNav({ viewer }: { viewer: Viewer }) {
  return <AreaNav label="KPI pages" links={LINKS.filter((link) => decideAccess(link.href, viewer) === "allow")} />;
}
