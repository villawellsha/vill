import Link from "next/link";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col items-center justify-center px-6 text-center">
      <p className="eyebrow text-primary">Not found</p>
      <h1 className="display mt-3 text-4xl">We could not find that page</h1>
      <p className="mt-4 text-muted-foreground">The link may be mistyped or no longer in use.</p>
      <Link href="/" className="mt-8 inline-flex h-12 items-center rounded-full bg-primary px-6 font-semibold text-primary-foreground">Go to the homepage</Link>
    </main>
  );
}
