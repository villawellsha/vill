import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { DEV_PASSWORD, authConfigured, usingDevPassword } from "@/lib/auth";
import { isAdmin } from "@/lib/auth-server";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Admin sign in", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  if (await isAdmin()) redirect("/admin");
  return (
    <main className="flex flex-1 items-center justify-center p-5">
      <div className="w-full max-w-sm rounded-lg border bg-card p-6">
        <h1 className="text-2xl font-semibold">Villa Wellsha admin</h1>
        <p className="mt-1 mb-5 text-muted-foreground">Sign in to manage bookings.</p>
        {!authConfigured() ? (
          <p role="alert" className="mb-4 rounded-md bg-[var(--status-off-bg)] p-3 text-sm text-[var(--status-off)]">
            Admin login is not set up. Set ADMIN_PASSWORD and SESSION_SECRET on the server, then restart.
          </p>
        ) : null}
        {usingDevPassword() ? (
          <p className="mb-4 rounded-md bg-[var(--status-pending-bg)] p-3 text-sm text-[var(--status-pending)]">
            Development mode: the password is <code className="font-semibold">{DEV_PASSWORD}</code>. Set ADMIN_PASSWORD
            before going live.
          </p>
        ) : null}
        <LoginForm />
        <p className="mt-5 text-sm">
          <Link href="/" className="text-accent underline underline-offset-4">
            Back to the website
          </Link>
        </p>
      </div>
    </main>
  );
}
