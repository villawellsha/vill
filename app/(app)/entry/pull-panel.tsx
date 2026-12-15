"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { cn, type ActionResult } from "@/lib/utils";
import { fetchNowAction } from "./suite-actions";

export type PullLine = { app: string; label: string; state: "ok" | "failed" | "none"; text: string };

/** Where the week's automatic figures stand, per source system, and "Fetch now". */
export function PullPanel({ week, lines, canFetch }: { week: string; lines: PullLine[]; canFetch: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult | null>(null);
  return (
    <section className="panel mb-5 p-4" aria-labelledby="pull-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 id="pull-title" className="eyebrow">
            Automatic figures
          </h2>
          <ul className="mt-2 space-y-1 text-sm">
            {lines.map((line) => (
              <li key={line.app} className="flex flex-wrap items-baseline gap-x-2">
                <span className={cn("font-medium first-letter:uppercase", line.state === "ok" ? "text-good" : line.state === "failed" ? "text-warn" : "text-muted-foreground")}>
                  {line.state === "ok" ? "✓" : line.state === "failed" ? "◌" : "–"} {line.label}
                </span>
                <span className={line.state === "failed" ? "text-foreground" : "text-muted-foreground"}>{line.text}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-col items-start gap-1 sm:items-end">
          <Button
            type="button"
            variant="outline"
            disabled={!canFetch || pending}
            onClick={() =>
              start(async () => {
                setResult(await fetchNowAction(week));
                router.refresh();
              })
            }
          >
            {pending ? "Fetching…" : "Fetch now"}
          </Button>
          <p className="max-w-56 text-xs text-muted-foreground sm:text-right">
            {canFetch ? "Replaces automatic values only. Typed and imported figures are never overwritten. Save typed figures first." : "Available once the week has ended."}
          </p>
        </div>
      </div>
      {result && (
        <p role={result.ok ? "status" : "alert"} className={cn("mt-3 rounded-md border px-3 py-2 text-sm", result.ok ? "border-good/40 bg-good-soft" : "border-warn/40 bg-warn-soft")}>
          {result.message}
        </p>
      )}
    </section>
  );
}
