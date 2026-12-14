import type { Metadata } from "next";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { PackageCard } from "@/components/site/package-card";
import { PageHeader } from "@/components/site/section";
import { listPackages } from "@/lib/repo/packages";
import { getSettings } from "@/lib/site";
import { OCCASIONS } from "@/lib/types";
import { cn } from "@/lib/utils";

const TITLE = "Packages and rates";
const DESCRIPTION =
  "Event and overnight-stay packages at Villa Wellsha, Novaliches, Quezon City: time windows, guests included, inclusions and starting rates.";
export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/packages" },
  openGraph: { title: `${TITLE} · Villa Wellsha`, description: DESCRIPTION, url: "/packages" },
  twitter: { card: "summary_large_image", title: `${TITLE} · Villa Wellsha`, description: DESCRIPTION },
};

type Search = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function PackagesPage({ searchParams }: { searchParams: Search }) {
  const sp = await searchParams;
  const kind = one(sp.kind) === "event" || one(sp.kind) === "stay" ? (one(sp.kind) as "event" | "stay") : undefined;
  const occasion = OCCASIONS.find((o) => o.slug === one(sp.occasion))?.slug;
  const settings = await getSettings();
  const all = await listPackages({ activeOnly: true });
  const shown = all.filter((p) => (!kind || p.kind === kind) && (!occasion || p.occasions.includes(occasion)));

  const href = (next: { kind?: string; occasion?: string }) => {
    const q = new URLSearchParams();
    if (next.kind) q.set("kind", next.kind);
    if (next.occasion) q.set("occasion", next.occasion);
    const s = q.toString();
    return s ? `/packages?${s}` : "/packages";
  };
  const chip = (active: boolean) =>
    cn(
      "flex min-h-11 items-center rounded-full border px-4 text-[0.95rem] font-medium transition-colors",
      active ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-muted",
    );

  return (
    <>
      <PageHeader eyebrow="Packages" title="Pick the shape of your day" lead="Every package is the whole venue, yours alone. Choose a time window, then check your date." />
      <div className="container-page py-10 md:py-14">
        <nav aria-label="Filter packages" className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-sm font-semibold text-muted-foreground">Type</span>
            <Link href={href({ occasion })} className={chip(!kind)} aria-current={!kind ? "true" : undefined}>
              All
            </Link>
            <Link href={href({ kind: "event", occasion })} className={chip(kind === "event")} aria-current={kind === "event" ? "true" : undefined}>
              Events
            </Link>
            <Link href={href({ kind: "stay", occasion })} className={chip(kind === "stay")} aria-current={kind === "stay" ? "true" : undefined}>
              Stays
            </Link>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-sm font-semibold text-muted-foreground">Occasion</span>
            <Link href={href({ kind })} className={chip(!occasion)} aria-current={!occasion ? "true" : undefined}>
              Any
            </Link>
            {OCCASIONS.map((o) => (
              <Link key={o.slug} href={href({ kind, occasion: o.slug })} className={chip(occasion === o.slug)} aria-current={occasion === o.slug ? "true" : undefined}>
                {o.label}
              </Link>
            ))}
          </div>
        </nav>

        {settings.rates_are_placeholder && shown.length ? (
          <p className="mt-6 rounded-md border border-dashed border-[var(--status-pending)] bg-[var(--status-pending-bg)] p-3 text-[var(--status-pending)]">
            Rates, times and inclusions shown are samples. Message us to confirm the current rates for your date.
          </p>
        ) : null}

        {shown.length ? (
          <ul className="mt-8 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {shown.map((p, i) => (
              <li key={p.id}>
                <PackageCard pkg={p} sampleRates={settings.rates_are_placeholder} priority={i < 3} />
              </li>
            ))}
          </ul>
        ) : (
          <div className="mt-10 rounded-lg border border-dashed bg-card p-10 text-center">
            <h2 className="text-2xl font-medium">{all.length ? "No package matches that filter" : "Packages are being set up"}</h2>
            <p className="mx-auto mt-2 max-w-md text-muted-foreground">
              {all.length ? "Try a different type or occasion, or ask us for a custom quote." : "Message us and we will tell you what is available for your date."}
            </p>
            <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
              {all.length ? (
                <Button asChild variant="outline">
                  <Link href="/packages">Show all packages</Link>
                </Button>
              ) : null}
              <Button asChild variant="accent">
                <Link href="/quote">Request a custom quote</Link>
              </Button>
            </div>
          </div>
        )}
      </div>
    </>
  );
}
