import type { Metadata } from "next";
import { AdminShell } from "@/components/admin-shell";
import { requireAccess } from "@/lib/auth";
import { shellData } from "@/lib/console";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Integration · Villa Wellsha admin", robots: { index: false, follow: false } };

export default async function IntegrationLayout({ children }: { children: React.ReactNode }) {
  const user = await requireAccess("owner");
  return <AdminShell user={user} {...(await shellData(user))}>{children}</AdminShell>;
}
