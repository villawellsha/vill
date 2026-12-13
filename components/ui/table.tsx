import * as React from "react";
import { cn } from "@/lib/utils";

/** Scrolls sideways on small screens. Give the name column `sticky` (see Th/Td). */
export function Table({ className, ...props }: React.TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div className="relative w-full overflow-x-auto">
      <table className={cn("w-full border-collapse text-sm", className)} {...props} />
    </div>
  );
}
export function Th({ className, sticky, ...props }: React.ThHTMLAttributes<HTMLTableCellElement> & { sticky?: boolean }) {
  return (
    <th
      scope="col"
      className={cn(
        "whitespace-nowrap border-b border-border bg-muted px-3 py-2 text-left text-xs font-semibold uppercase tracking-wide text-muted-foreground",
        sticky && "sticky left-0 z-10",
        className,
      )}
      {...props}
    />
  );
}
export function Td({ className, sticky, ...props }: React.TdHTMLAttributes<HTMLTableCellElement> & { sticky?: boolean }) {
  return (
    <td
      className={cn(
        "border-b border-border px-3 py-2 align-middle",
        sticky && "sticky left-0 z-10 bg-card font-medium shadow-[1px_0_0_var(--border)]",
        className,
      )}
      {...props}
    />
  );
}

/** A designed empty state with one next step. */
export function EmptyState({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="text-sm text-muted-foreground">{children}</div>}
    </div>
  );
}
