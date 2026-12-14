import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-full font-semibold transition-colors disabled:pointer-events-none disabled:opacity-60",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground hover:bg-primary/90",
        outline: "border border-input bg-card hover:bg-muted",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/70",
        dark: "bg-accent text-accent-foreground hover:bg-accent/90",
        light: "bg-card text-foreground hover:bg-card/90",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive/90",
        ghost: "hover:bg-muted",
        link: "rounded-none text-primary underline underline-offset-4 hover:no-underline",
      },
      size: {
        default: "h-11 px-5 text-sm",
        lg: "h-13 px-7 text-base",
        sm: "h-9 px-3.5 text-sm",
        xs: "h-8 px-3 text-xs",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement> & VariantProps<typeof buttonVariants>;

export function Button({ className, variant, size, ...props }: ButtonProps) {
  return <button className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}

/**
 * A link that looks like a button. A plain anchor: the public pages are
 * server-rendered and carry no per-link script, which keeps them fast on phones.
 */
export function ButtonLink({
  className, variant, size, prefetch: _prefetch, ...props
}: React.AnchorHTMLAttributes<HTMLAnchorElement> & VariantProps<typeof buttonVariants> & { href: string; prefetch?: boolean }) {
  void _prefetch;
  return <a className={cn(buttonVariants({ variant, size }), className)} {...props} />;
}
