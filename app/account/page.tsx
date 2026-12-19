import Link from "next/link";
import { Suspense } from "react";
import { Card, Loading, PageHeading } from "@/components/ui";
import { ROLE_LABELS } from "@/lib/auth/roles";
import { requireAccess } from "@/lib/auth/session";
import { ProfileForm } from "./profile-form";

async function Overview() {
  const viewer = await requireAccess("/account");
  return (
    <div className="space-y-6">
      <Card>
        <h2 className="text-lg font-medium">Your rentals</h2>
        <ul className="mt-2 space-y-1">
          <li>
            <Link href="/account/applications" className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
              My applications
            </Link>
          </li>
          <li>
            <Link href="/account/bookings" className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
              My bookings
            </Link>
          </li>
          <li>
            <Link href="/account/lease" className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
              My lease
            </Link>
          </li>
          <li>
            <Link href="/account/payments" className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
              Charges and payments
            </Link>
          </li>
        </ul>
      </Card>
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
