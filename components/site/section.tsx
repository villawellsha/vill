import { cn } from "@/lib/utils";

export function Section({
  id,
  className,
  children,
  tone = "plain",
}: {
  id?: string;
  className?: string;
  children: React.ReactNode;
  tone?: "plain" | "muted" | "dark";
}) {
  return (
    <section
      id={id}
      className={cn(
        "py-16 md:py-24",
        tone === "muted" && "bg-muted",
        tone === "dark" && "bg-primary text-primary-foreground",
        className,
      )}
    >
      <div className="container-page">{children}</div>
    </section>
  );
}

export function Eyebrow({ children, className }: { children: React.ReactNode; className?: string }) {
  return <p className={cn("mb-3 text-sm font-bold uppercase tracking-[0.18em] text-accent", className)}>{children}</p>;
}

export function SectionHeading({ children, className }: { children: React.ReactNode; className?: string }) {
  return <h2 className={cn("text-3xl font-semibold tracking-tight text-primary md:text-[2.6rem]", className)}>{children}</h2>;
}

export function PageHeader({ eyebrow, title, lead }: { eyebrow?: string; title: string; lead?: string }) {
  return (
    <div className="bg-primary text-primary-foreground">
      <div className="container-page py-12 md:py-16">
        {eyebrow ? <Eyebrow className="text-accent-soft">{eyebrow}</Eyebrow> : null}
        <h1 className="text-4xl font-semibold tracking-tight md:text-5xl">{title}</h1>
        {lead ? <p className="mt-4 max-w-2xl text-lg text-primary-foreground/85">{lead}</p> : null}
      </div>
    </div>
  );
}

export function PlaceholderTag({ children = "Placeholder" }: { children?: React.ReactNode }) {
  return (
    <span className="inline-flex items-center rounded-full border border-dashed border-[var(--status-pending)] bg-[var(--status-pending-bg)] px-2 py-0.5 text-xs font-semibold text-[var(--status-pending)]">
      {children}
    </span>
  );
}

/** Small honest label for stock photography. */
export function Illustrative({ className }: { className?: string }) {
  return (
    <span className={cn("absolute bottom-2 right-2 rounded-sm bg-black/60 px-2 py-0.5 text-xs font-medium text-white", className)}>
      Illustrative photo
    </span>
  );
}
