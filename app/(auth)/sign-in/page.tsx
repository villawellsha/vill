import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Card, Loading, Notice, PageHeading } from "@/components/ui";
import { safeNext } from "@/lib/auth/safe-next";
import { supabaseConfigured } from "@/lib/env";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Sign in" };

const LINK_MESSAGES: Record<string, string> = {
  link: "That link has expired or was already used. Sign in, or ask for a new link.",
};

async function FormWithAddress({ searchParams }: Pick<PageProps<"/sign-in">, "searchParams">) {
  const params = await searchParams;
  const next = safeNext(params.next) ?? "";
  const problem = typeof params.error === "string" ? LINK_MESSAGES[params.error] : undefined;
  return (
    <div className="space-y-4">
      {problem ? <Notice tone="warn">{problem}</Notice> : null}
      {next ? <Notice>Sign in to continue.</Notice> : null}
      <SignInForm next={next} />
    </div>
  );
}

export default function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  return (
    <div className="mx-auto max-w-md">
      <PageHeading title="Sign in" />
      <Card>
        {supabaseConfigured() ? null : (
          <div className="mb-4">
            <Notice tone="warn">Sign-in is not set up on this site yet.</Notice>
          </div>
        )}
        <Suspense fallback={<Loading />}>
          <FormWithAddress searchParams={searchParams} />
        </Suspense>
      </Card>
      <p className="mt-4 text-sm">
        <Link href="/reset-password" className="text-brand underline underline-offset-2">
          Forgot your password?
        </Link>
      </p>
      <p className="mt-2 text-sm">
        New here?{" "}
        <Link href="/sign-up" className="text-brand underline underline-offset-2">
          Create an account
        </Link>
      </p>
    </div>
  );
}
