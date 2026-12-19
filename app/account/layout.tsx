import type { Metadata } from "next";
import { AreaNav } from "@/components/area-nav";

export const metadata: Metadata = { title: "My account" };

export default function AccountLayout({ children }: LayoutProps<"/account">) {
  return (
    <>
      <AreaNav label="My account" links={[
          { href: "/account", label: "Overview" },
          { href: "/account/applications", label: "My applications" },
          { href: "/account/bookings", label: "My bookings" },
          { href: "/account/lease", label: "My lease" },
          { href: "/account/payments", label: "Charges and payments" },
          { href: "/account/checklists", label: "Checklists" },
          { href: "/account/tickets", label: "Maintenance tickets" },
        ]} />
      {children}
    </>
  );
}
