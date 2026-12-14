import { redirect } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { isLoggedIn } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { getSetting } from "@/lib/db-core";
import { authConfig } from "@/lib/session";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Log in" };

export default async function LoginPage() {
  if (await isLoggedIn()) redirect("/dashboard");
  const config = authConfig();
  const company = await getSetting(await getDb(), "company_name", "Your Company");
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <h1 className="text-xl font-semibold">{company}</h1>
        <p className="mb-4 text-sm text-muted-foreground">HR records, attendance and leave</p>
        {!config.ready && (
          <p role="alert" className="mb-4 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
            Login is switched off. Set <code>ADMIN_PASSWORD</code> and <code>SESSION_SECRET</code> on the server, then restart.
          </p>
        )}
        {config.ready && config.usingDefaults && (
          <p role="alert" className="mb-4 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <strong>Development mode:</strong> the password is <code>admin</code> and the session secret is fixed. Set{" "}
            <code>ADMIN_PASSWORD</code> and <code>SESSION_SECRET</code> before real use.
          </p>
        )}
        <Card>
          <CardContent>
            <LoginForm disabled={!config.ready} />
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
