import * as React from "react";
import Link from "next/link";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { BookingStatus, InquiryStatus } from "@/lib/types";

export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: React.ReactNode;
  children?: React.ReactNode;
}) {
  return (
    <header className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="font-sans text-2xl font-semibold">{title}</h1>
        {description ? <p className="mt-1 text-muted-foreground">{description}</p> : null}
      </div>
      {children ? <div className="flex flex-wrap gap-2">{children}</div> : null}
    </header>
  );
}

export function EmptyState({
  title,
  children,
  className,
}: {
  title: string;
  children?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("rounded-lg border border-dashed bg-card px-5 py-8 text-center", className)}>
      <p className="font-medium">{title}</p>
      {children ? <div className="mt-2 flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-sm text-muted-foreground [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center">{children}</div> : null}
    </div>
  );
}

export function StatusBadge({ status }: { status: BookingStatus }) {
  return <Badge variant={status}>{status}</Badge>;
}

const INQUIRY_VARIANT: Record<InquiryStatus, "pending" | "ongoing" | "confirmed" | "completed"> = {
  new: "pending",
  contacted: "ongoing",
  won: "confirmed",
  lost: "completed",
};
export function InquiryBadge({ status }: { status: InquiryStatus }) {
  return <Badge variant={INQUIRY_VARIANT[status]}>{status}</Badge>;
}

export function PlaceholderBadge({ children = "Placeholder" }: { children?: React.ReactNode }) {
  return <Badge variant="warning">{children}</Badge>;
}

export function Notice({ tone = "warn", children, className }: { tone?: "warn" | "info"; children: React.ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        "rounded-md p-3 text-sm",
        tone === "warn" ? "bg-[var(--status-pending-bg)] text-[var(--status-pending)]" : "bg-muted text-muted-foreground",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function TextLink({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <Link href={href} className={cn("text-accent underline underline-offset-4 hover:no-underline", className)}>
      {children}
    </Link>
  );
}

/** Definition row used on detail pages. */
export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-wrap justify-between gap-x-4 gap-y-0.5 border-b py-2 last:border-b-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right break-words">{children}</dd>
    </div>
  );
}

export const SOURCE_LABELS: Record<string, string> = {
  website: "Website",
  facebook: "Facebook",
  phone: "Phone",
  walk_in: "Walk-in",
  airbnb: "Airbnb",
  other: "Other",
  maintenance: "Maintenance",
  owner: "Owner",
};
