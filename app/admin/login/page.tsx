import type { Metadata } from "next";
import Link from "next/link";
import { Card, CardContent } from "@/components/ui/card";
import { brand } from "@/lib/brand";
import { authConfig } from "@/lib/session";
import { shopRuntime } from "@/lib/suite-core";
import { launcherUrl } from "@/lib/suite/session";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Admin login", robots: { index: false, follow: false } };
export const dynamic = "force-dynamic";

export default function LoginPage() {
  const config = authConfig();
  // Shown only when the launcher has an address (SUITE_URL_KPI). The password below keeps working either way.
  const launcher = launcherUrl(shopRuntime());
  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-4 py-10">
      <h1 className="text-xl font-semibold">{brand.name} admin</h1>
      <p className="mb-5 mt-1 text-sm text-muted-foreground">Orders, products and settings.</p>
      <Card>
        <CardContent>
          {!config.ready && (
            <p role="alert" className="mb-4 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Login is switched off: {config.missing.join(" and ")} {config.missing.length === 1 ? "is" : "are"} not set on the server. Copy <code>.env.example</code> to{" "}
              <code>.env.local</code>, fill in both values and restart.
            </p>
          )}
          <LoginForm />
        </CardContent>
      </Card>
      {launcher && (
        <p className="mt-4 text-sm text-muted-foreground">
          Staff sign in once for every system at the{" "}
          <a href={launcher} className="underline underline-offset-4" data-launcher-link>
            Villa Wellsha launcher
          </a>
          . The password above is the fallback for when the launcher is down.
        </p>
      )}
      <Link href="/" className="mt-5 text-sm text-muted-foreground underline underline-offset-4">
        Back to the store
      </Link>
    </main>
  );
}
