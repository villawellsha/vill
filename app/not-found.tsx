import type { Metadata } from "next";
import Link from "next/link";
import { site } from "@/content/site";
import { primaryMobile, telHref } from "@/lib/content";

export const metadata: Metadata = { title: `Page not found | ${site.business.name}` };

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center px-5 py-20 text-center">
      <p className="font-heading text-2xl font-semibold tracking-tight">{site.business.name}</p>
      <p className="eyebrow mt-10">Page not found</p>
      <h1 className="mt-3 max-w-xl text-4xl font-semibold leading-tight tracking-tight sm:text-6xl">
        This page has left the party.
      </h1>
      <p className="lede mt-5 max-w-md">
        The link may be old or mistyped. Everything about {site.business.name} is on the home page.
      </p>
      <div className="mt-8 flex flex-col gap-3 sm:flex-row">
        <Link href="/" className="btn btn-primary">
          Back to the home page
        </Link>
        {primaryMobile && (
          <a href={telHref(primaryMobile)} className="btn btn-secondary">
            Call {primaryMobile}
          </a>
        )}
      </div>
    </main>
  );
}
