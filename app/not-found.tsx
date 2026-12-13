import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-4 text-center">
      <h1 className="text-xl font-semibold">Page not found</h1>
      <p className="text-sm text-muted-foreground">The link may be old, or the record may not exist.</p>
      <Link href="/dashboard" className="text-primary underline underline-offset-4">
        Back to the dashboard
      </Link>
    </main>
  );
}
