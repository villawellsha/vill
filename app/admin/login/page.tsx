import type { Metadata } from "next";
import Link from "next/link";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Input, Label } from "@/components/ui/input";
import { authConfig } from "@/lib/session";
import { readSuiteConfig } from "@/lib/suite/config";
import { launcherUrl } from "@/lib/suite/session";
import { login } from "./actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Staff login", robots: { index: false, follow: false } };

export default function LoginPage() {
  const config = authConfig();
  // The suite launcher is the usual way in; this page stays as the fallback (SPEC-07 section 5).
  const launcher = launcherUrl({ config: readSuiteConfig("book") });
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-4 py-10">
      <p className="eyebrow text-primary">Villa Wellsha</p>
      <h1 className="display mt-2 text-3xl">Staff login</h1>
      {!config.ready && (
        <p role="alert" className="mt-5 rounded-lg border border-bad/30 bg-bad-soft px-4 py-3 text-sm text-bad">
          Login is switched off: {config.missing.join(" and ")} must be set on the server. See .env.example.
        </p>
      )}
      <ActionForm action={login} className="mt-6">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" autoComplete="current-password" required autoFocus />
        <SubmitButton className="mt-4 w-full" pendingText="Checking…">Log in</SubmitButton>
      </ActionForm>
      {launcher && (
        <p className="mt-6 text-sm text-muted-foreground">
          This password is the owner&apos;s. Managers and staff sign in at the{" "}
          <a href={launcher} className="text-primary underline underline-offset-4">suite launcher</a>.
        </p>
      )}
      <Link href="/" className="mt-8 text-sm text-muted-foreground underline underline-offset-4">Back to the website</Link>
    </main>
  );
}
