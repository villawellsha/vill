import Link from "next/link";
import { hrLinks } from "@/lib/hr/access";
import { getViewer } from "@/lib/auth/session";

/** Links between the HR screens, limited to what this person's hr_role opens. Wraps instead of scrolling sideways. */
export async function HrNav() {
  const viewer = await getViewer();
  if (!viewer) return null;
  return (
    <nav aria-label="HR" className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-sm">
      {hrLinks(viewer).map((link) => (
        <Link key={link.href} href={link.href} className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
          {link.label}
        </Link>
      ))}
    </nav>
  );
}
