import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-xs font-medium",
  {
    variants: {
      tone: {
        green: "border-green-300 bg-green-50 text-green-800",
        amber: "border-amber-300 bg-amber-50 text-amber-900",
        red: "border-red-300 bg-red-50 text-red-800",
        blue: "border-blue-300 bg-blue-50 text-blue-800",
        grey: "border-slate-300 bg-slate-100 text-slate-700",
        outline: "border-slate-400 bg-transparent text-slate-700 border-dashed",
      },
    },
    defaultVariants: { tone: "grey" },
  },
);

export type Tone = NonNullable<VariantProps<typeof badgeVariants>["tone"]>;

export function Badge({ className, tone, ...props }: React.HTMLAttributes<HTMLSpanElement> & { tone?: Tone }) {
  return <span className={cn(badgeVariants({ tone }), className)} {...props} />;
}
