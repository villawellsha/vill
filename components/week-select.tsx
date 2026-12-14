"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { cn } from "@/lib/utils";

export type WeekOption = { value: string; label: string };

/** Week picker: a select of weeks plus earlier / later steps. Navigates with ?week=YYYY-MM-DD. */
export function WeekSelect({
  basePath,
  week,
  options,
  previous,
  next,
  className,
}: {
  basePath: string;
  week: string;
  options: WeekOption[];
  previous: string | null;
  next: string | null;
  className?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const href = (w: string) => `${basePath}?week=${w}`;
  const step = "grid size-9 shrink-0 place-items-center rounded-md border border-border-strong bg-card text-muted-foreground hover:bg-muted hover:text-foreground";
  return (
    <div className={cn("no-print flex items-center gap-1.5", pending && "opacity-70", className)}>
      {previous ? (
        <Link href={href(previous)} aria-label="Earlier week" className={step}>
          <span aria-hidden>‹</span>
        </Link>
      ) : (
        <span aria-hidden className={cn(step, "opacity-30")}>‹</span>
      )}
      <label className="sr-only" htmlFor="week-select">
        Week
      </label>
      <select
        id="week-select"
        value={week}
        onChange={(event) => startTransition(() => router.push(href(event.target.value)))}
        className="h-9 min-w-0 max-w-[15.5rem] rounded-md border border-border-strong bg-card px-2 text-sm"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      {next ? (
        <Link href={href(next)} aria-label="Later week" className={step}>
          <span aria-hidden>›</span>
        </Link>
      ) : (
        <span aria-hidden className={cn(step, "opacity-30")}>›</span>
      )}
    </div>
  );
}
