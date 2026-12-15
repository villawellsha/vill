import type { Metadata } from "next";
import { AdminShell } from "@/components/admin-shell";
import { requireUser } from "@/lib/auth";
import { shellData } from "@/lib/console";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: { default: "Admin", template: "%s · Villa Wellsha admin" }, robots: { index: false, follow: false } };

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return <AdminShell user={user} {...(await shellData(user))}>{children}</AdminShell>;
}
