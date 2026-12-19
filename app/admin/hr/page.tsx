import type { Metadata } from "next";
import { Suspense } from "react";
import { EmptyState, Loading, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";

export const metadata: Metadata = { title: "HR" };

async function Overview() {
  await requireAccess("/admin/hr");
  return <EmptyState title="No HR records yet">Employees, schedules, leave and pay periods will appear here.</EmptyState>;
}

export default function HrPage() {
  return (
    <>
      <PageHeading title="HR" />
      <Suspense fallback={<Loading />}>
        <Overview />
      </Suspense>
    </>
  );
}
