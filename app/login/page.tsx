import { redirect } from "next/navigation";
import { Card, CardContent } from "@/components/ui/card";
import { getSession } from "@/lib/auth";
import { APP_NAME, BRAND } from "@/lib/brand";
import { authConfig } from "@/lib/session";
import { LoginForm } from "./login-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Log in" };

export default async function LoginPage() {
  const actor = await getSession();
  if (actor) redirect(actor.role === "owner" ? "/dashboard" : "/use");
  const config = authConfig();
  return (
    <main className="flex min-h-dvh items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <h1 className="text-xl font-semibold">{BRAND}</h1>
        <p className="mb-4 text-sm text-muted-foreground">{APP_NAME}</p>
        {!config.ready && (
          <p role="alert" className="mb-4 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
            {config.reason === "identical" ? (
              <>
                Login is switched off: <code>OWNER_PASSWORD</code> and <code>STAFF_PASSWORD</code> are the same. Set two different passwords on the
                server, then restart.
              </>
            ) : (
              <>
                Login is switched off. Set <code>OWNER_PASSWORD</code> and <code>SESSION_SECRET</code> on the server, then restart.
              </>
            )}
          </p>
        )}
        {config.ready && config.usingDefaults && (
          <p role="alert" className="mb-4 rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <strong>Development mode:</strong> the passwords are <code>owner</code> and <code>staff</code> and the session secret is fixed. Set{" "}
            <code>OWNER_PASSWORD</code>, <code>STAFF_PASSWORD</code> and <code>SESSION_SECRET</code> before real use.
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
