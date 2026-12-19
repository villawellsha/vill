import type { Metadata } from "next";
import { Suspense } from "react";
import { EmptyState, Loading, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";

export const metadata: Metadata = { title: "Staff" };

async function Overview() {
  await requireAccess("/staff");
  return <EmptyState title="Nothing here yet">Your schedule, attendance and leave will appear here.</EmptyState>;
}

export default function StaffPage() {
  return (
    <>
      <PageHeading title="Staff self-service" />
      <Suspense fallback={<Loading />}>
        <Overview />
      </Suspense>
    </>
  );
}
