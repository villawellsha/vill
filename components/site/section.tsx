import * as React from "react";
import { cn } from "@/lib/utils";

export function Section({ className, children, ...props }: React.HTMLAttributes<HTMLElement>) {
  return (
    <section className={cn("mx-auto max-w-6xl px-4 py-16 md:px-6 md:py-24", className)} {...props}>
      {children}
    </section>
  );
}

export function SectionHeading({ eyebrow, title, children, className }: { eyebrow?: string; title: string; children?: React.ReactNode; className?: string }) {
  return (
    <div className={cn("max-w-2xl", className)}>
      {eyebrow && <p className="eyebrow text-primary">{eyebrow}</p>}
      <h2 className="display mt-3 text-[2rem] md:text-[2.75rem]">{title}</h2>
      {children && <div className="mt-4 text-base text-muted-foreground md:text-lg">{children}</div>}
    </div>
  );
}

/** The top of an inner page. */
export function PageIntro({ eyebrow, title, children }: { eyebrow?: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="border-b border-border bg-muted/60">
      <div className="mx-auto max-w-6xl px-4 py-12 md:px-6 md:py-16">
        {eyebrow && <p className="eyebrow text-primary">{eyebrow}</p>}
        <h1 className="display mt-3 max-w-3xl text-[2.25rem] md:text-[3.25rem]">{title}</h1>
        {children && <div className="mt-4 max-w-2xl text-base text-muted-foreground md:text-lg">{children}</div>}
      </div>
    </div>
  );
}

/** A designed empty state with one next step. */
export function EmptyNote({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-input bg-card px-6 py-12 text-center">
      <p className="display text-2xl">{title}</p>
      {children && <div className="mx-auto mt-3 max-w-md text-muted-foreground">{children}</div>}
    </div>
  );
}
