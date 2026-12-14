import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva("inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold", {
  variants: {
    tone: {
      green: "border-ok/30 bg-ok-soft text-ok",
      amber: "border-warn/30 bg-warn-soft text-warn",
      red: "border-bad/30 bg-bad-soft text-bad",
      grey: "border-border bg-muted text-muted-foreground",
      dark: "border-accent bg-accent text-accent-foreground",
      outline: "border-dashed border-input bg-transparent text-muted-foreground",
    },
  },
  defaultVariants: { tone: "grey" },
});

export type Tone = NonNullable<VariantProps<typeof badgeVariants>["tone"]>;

export function Badge({ className, tone, ...props }: React.HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
