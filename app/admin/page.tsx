import { Suspense } from "react";
import { EmptyState, Loading, PageHeading } from "@/components/ui";
import { ROLE_LABELS } from "@/lib/auth/roles";
import { requireAccess } from "@/lib/auth/session";

async function Overview() {
  const viewer = await requireAccess("/admin");
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        Signed in as {viewer.fullName || viewer.email} ({ROLE_LABELS[viewer.role]}).
      </p>
      <EmptyState title="No operations to show yet">
        Units, bookings, leases and payments will appear here as they are set up.
      </EmptyState>
    </div>
  );
}

export default function AdminPage() {
  return (
    <>
      <PageHeading title="Back office" />
      <Suspense fallback={<Loading />}>
        <Overview />
      </Suspense>
    </>
  );
}
