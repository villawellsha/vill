import Link from "next/link";

export type AreaLink = { href: string; label: string };

/** A wrapping row of links for one area. Wraps instead of scrolling sideways. */
export function AreaNav({ label, links }: { label: string; links: AreaLink[] }) {
  if (links.length === 0) return null;
  return (
    <nav aria-label={label} className="mb-6 flex flex-wrap gap-x-5 gap-y-1 border-b border-line pb-2">
      {links.map((link) => (
        <Link key={link.href} href={link.href} className="inline-flex min-h-11 items-center text-sm font-medium text-brand hover:text-brand-dark">
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
