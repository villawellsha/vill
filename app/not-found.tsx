import Link from "next/link";
import { Button } from "@/components/ui/button";

export const metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <main id="main" className="flex flex-1 items-center">
      <div className="container-page py-24 text-center">
        <p className="text-sm font-semibold uppercase tracking-[0.14em] text-accent">404</p>
        <h1 className="mt-3 text-4xl font-semibold tracking-tight md:text-6xl">This page is not booked</h1>
        <p className="mx-auto mt-4 max-w-md text-lg text-muted-foreground">The link is broken or the page has moved. Your date might still be free.</p>
        <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
          <Button asChild variant="accent" size="lg">
            <Link href="/book">Check your date</Link>
          </Button>
          <Button asChild variant="outline" size="lg">
            <Link href="/">Back to home</Link>
          </Button>
        </div>
      </div>
    </main>
  );
}
