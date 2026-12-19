import type { Metadata } from "next";
import { AreaNav } from "@/components/area-nav";
import { STAFF_LINKS } from "@/lib/hr/access";

/** Staff self-service holds a person's own HR records: never indexed. next.config.ts also sends `Cache-Control: no-store`. */
export const metadata: Metadata = { title: "Staff", robots: { index: false, follow: false } };

export default function StaffLayout({ children }: LayoutProps<"/staff">) {
  return (
    <>
      <AreaNav label="Staff self-service" links={STAFF_LINKS} />
      {children}
    </>
  );
}
