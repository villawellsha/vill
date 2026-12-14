"use client";

import { Button } from "@/components/ui/button";

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md flex-col items-center justify-center px-5 text-center">
      <h1 className="font-display text-4xl tracking-tight">Something went wrong</h1>
      <p className="mt-3 text-muted-foreground">Nothing was changed. Please try again; if it keeps happening, message us.</p>
      <Button size="lg" className="mt-7" onClick={reset}>
        Try again
      </Button>
    </main>
  );
}
