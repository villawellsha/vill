import Link from "next/link";

/** Where this page sits in Inventory. Wraps on a narrow screen. */
export function Crumbs({ trail }: { trail: { href: string; label: string }[] }) {
  return (
    <nav aria-label="Breadcrumb" className="mb-3 flex flex-wrap items-center gap-x-2 text-sm text-muted">
      {trail.map((step, index) => (
        <span key={step.href} className="inline-flex items-center gap-x-2">
          {index > 0 ? <span aria-hidden="true">/</span> : null}
          <Link href={step.href} className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
            {step.label}
          </Link>
        </span>
      ))}
    </nav>
  );
}

export function Facts({ rows }: { rows: [string, React.ReactNode][] }) {
  return (
    <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-[12rem_1fr]">
      {rows.map(([term, value]) => (
        <div key={term} className="contents">
          <dt className="font-medium text-muted">{term}</dt>
          <dd className="mb-2 whitespace-pre-line sm:mb-0">{value === "" || value === null || value === undefined ? "Not set" : value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Fold({ title, children, open = false }: { title: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details open={open} className="rounded-lg border border-line bg-paper">
      <summary className="flex min-h-11 cursor-pointer items-center px-4 font-medium text-brand">{title}</summary>
      <div className="border-t border-line p-4">{children}</div>
    </details>
  );
}
