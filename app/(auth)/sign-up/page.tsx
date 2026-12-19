import type { Metadata } from "next";
import Link from "next/link";
import { Card, Notice, PageHeading } from "@/components/ui";
import { supabaseConfigured } from "@/lib/env";
import { SignUpForm } from "./sign-up-form";

export const metadata: Metadata = { title: "Create an account" };

export default function SignUpPage() {
  return (
    <div className="mx-auto max-w-md">
      <PageHeading title="Create an account" lead="For applying, booking, and managing your rental." />
      <Card>
        {supabaseConfigured() ? null : (
          <div className="mb-4">
            <Notice tone="warn">Sign-up is not set up on this site yet.</Notice>
          </div>
        )}
        <SignUpForm />
      </Card>
      <p className="mt-4 text-sm">
        Already have an account?{" "}
        <Link href="/sign-in" className="text-brand underline underline-offset-2">
          Sign in
        </Link>
      </p>
    </div>
  );
}
