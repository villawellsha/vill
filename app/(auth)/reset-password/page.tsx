import type { Metadata } from "next";
import Link from "next/link";
import { Card, PageHeading } from "@/components/ui";
import { ResetForm } from "./reset-form";

export const metadata: Metadata = { title: "Reset your password" };

export default function ResetPasswordPage() {
  return (
    <div className="mx-auto max-w-md">
      <PageHeading title="Reset your password" lead="Enter your email and we will send a link to choose a new password." />
      <Card>
        <ResetForm />
      </Card>
      <p className="mt-4 text-sm">
        <Link href="/sign-in" className="text-brand underline underline-offset-2">
          Back to sign in
        </Link>
      </p>
    </div>
  );
}
