import type { Metadata } from "next";
import Link from "next/link";
import { PageHeading } from "@/components/ui";

export const metadata: Metadata = { title: "No access", robots: { index: false } };

export default function NoAccessPage() {
  return (
    <>
      <PageHeading
        title="You do not have access to this page"
        lead="Your account is signed in, but this area is for other roles. If you think this is a mistake, ask the office to check your role."
      />
      <p className="flex flex-wrap gap-x-6 gap-y-2">
        <Link href="/account" className="text-brand underline underline-offset-2">
          Go to your account
        </Link>
        <Link href="/" className="text-brand underline underline-offset-2">
          Go to the home page
        </Link>
      </p>
    </>
  );
}
