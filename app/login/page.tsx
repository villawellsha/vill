import type { Metadata } from "next";
import { BRAND } from "@/lib/brand";
import { authConfig } from "@/lib/session";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Log in" };
export const dynamic = "force-dynamic";

export default function LoginPage() {
  const config = authConfig();
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="panel w-full max-w-sm p-6">
        <p className="eyebrow">{BRAND.product}</p>
        <h1 className="mt-1 text-lg font-semibold leading-snug">{BRAND.name}</h1>
        <p className="mb-5 mt-2 text-sm text-muted-foreground">One password. It decides whether you sign in as the owner or as a viewer.</p>
        {!config.ready && (
          <p role="alert" className="mb-4 rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-sm">
            {config.reason}
          </p>
        )}
        {config.ready && config.usingDefaults && (
          <p className="mb-4 rounded-md border border-warn/40 bg-warn-soft px-3 py-2 text-sm">
            <strong>Development mode:</strong> the owner password is <code>admin</code>. Set <code>ADMIN_PASSWORD</code> and <code>SESSION_SECRET</code> before real use.
          </p>
        )}
        <LoginForm disabled={!config.ready} />
      </div>
    </main>
  );
}
