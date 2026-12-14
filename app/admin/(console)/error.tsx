"use client";

import { Button } from "@/components/ui/button";

// Shown when an admin page or action fails. The usual cause is a session that
// ended while the page was open: the server refuses the action and changes nothing.
export default function AdminError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="mx-auto max-w-md py-16 text-center">
      <h1 className="text-xl font-semibold">That did not go through</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        Nothing was changed. If you have been away for a while, your login has probably ended: log in again and repeat the last step.
      </p>
      <div className="mt-5 flex justify-center gap-2">
        {/* A full page load, so the server decides whether a login is needed. */}
        <a href="/admin/login" className="inline-flex h-10 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground">
          Log in again
        </a>
        <Button variant="outline" onClick={reset}>
          Try again
        </Button>
      </div>
    </div>
  );
}
