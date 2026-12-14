import { BrandMark } from "@/components/icons";

/** A designed empty state: what is going on, and one next step. */
export function StoreEmpty({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center px-5 py-16 text-center">
      <span className="flex h-16 w-16 items-center justify-center rounded-full bg-muted text-accent">
        <BrandMark width={30} height={30} />
      </span>
      <h2 className="mt-5 font-display text-2xl">{title}</h2>
      <div className="mt-2 text-muted-foreground">{children}</div>
      {action && <div className="mt-6">{action}</div>}
    </div>
  );
}
