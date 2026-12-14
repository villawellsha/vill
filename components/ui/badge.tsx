import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva("inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap", {
  variants: {
    variant: {
      default: "bg-muted text-foreground",
      accent: "bg-accent-soft text-accent",
      outline: "border text-muted-foreground",
      pending: "bg-[var(--status-pending-bg)] text-[var(--status-pending)]",
      confirmed: "bg-[var(--status-confirmed-bg)] text-[var(--status-confirmed)]",
      ongoing: "bg-[var(--status-ongoing-bg)] text-[var(--status-ongoing)]",
      completed: "bg-[var(--status-done-bg)] text-[var(--status-done)]",
      declined: "bg-[var(--status-off-bg)] text-[var(--status-off)]",
      cancelled: "bg-[var(--status-off-bg)] text-[var(--status-off)]",
      warning: "bg-[var(--status-pending-bg)] text-[var(--status-pending)] border border-[var(--status-pending)]/40",
    },
  },
  defaultVariants: { variant: "default" },
});

export interface BadgeProps extends React.HTMLAttributes<HTMLSpanElement>, VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export { Badge, badgeVariants };
