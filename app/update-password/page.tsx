import type { Metadata } from "next";
import { Suspense } from "react";
import { Card, Loading, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { UpdatePasswordForm } from "./update-password-form";

export const metadata: Metadata = { title: "Choose a new password" };

async function Guarded() {
  await requireAccess("/update-password");
  return <UpdatePasswordForm />;
}

export default function UpdatePasswordPage() {
  return (
    <div className="mx-auto max-w-md">
      <PageHeading title="Choose a new password" />
      <Card>
        <Suspense fallback={<Loading />}>
          <Guarded />
        </Suspense>
      </Card>
    </div>
  );
}
