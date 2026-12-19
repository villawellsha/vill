import Link from "next/link";
import { Suspense } from "react";
import { Card, EmptyState, Loading, PageHeading } from "@/components/ui";
import { ROLE_LABELS } from "@/lib/auth/roles";
import { requireAccess } from "@/lib/auth/session";
import { ProfileForm } from "./profile-form";

async function Overview() {
  const viewer = await requireAccess("/account");
  return (
    <div className="space-y-6">
      <EmptyState title="Nothing to show yet">
        Your applications, bookings, lease and payments will appear here.
      </EmptyState>
      <Card>
        <h2 className="text-lg font-medium">Your details</h2>
        <dl className="mt-3 grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-muted">Email</dt>
            <dd>{viewer.email ?? "Not set"}</dd>
          </div>
          <div>
            <dt className="text-muted">Account type</dt>
            <dd>{ROLE_LABELS[viewer.role]}</dd>
          </div>
        </dl>
        <div className="mt-4 max-w-md">
          <ProfileForm fullName={viewer.fullName} mobile={viewer.mobile} />
        </div>
        <p className="mt-4 text-sm">
          <Link href="/update-password" className="text-brand underline underline-offset-2">
            Change your password
          </Link>
        </p>
      </Card>
    </div>
  );
}

export default function AccountPage() {
  return (
    <>
      <PageHeading title="My account" />
      <Suspense fallback={<Loading />}>
        <Overview />
      </Suspense>
    </>
  );
}
