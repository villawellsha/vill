import Link from "next/link";
import { site } from "@/content/site";
import { Logo } from "./header";

export function SiteFooter() {
  return (
    <footer className="bg-accent text-accent-foreground">
      <div className="mx-auto grid max-w-6xl gap-10 px-4 py-14 md:grid-cols-[1.4fr_1fr_1fr] md:px-6">
        <div>
          <Logo />
          <address className="mt-5 max-w-xs text-sm not-italic leading-relaxed opacity-85">{site.address}</address>
        </div>
        <div className="text-sm">
          <h2 className="eyebrow opacity-70">Contact</h2>
          <ul className="mt-4 space-y-1">
            <li><a className="inline-block py-1.5 underline-offset-4 hover:underline" href={site.mobileHref}>{site.mobile}</a></li>
            <li><a className="inline-block break-all py-1.5 underline-offset-4 hover:underline" href={`mailto:${site.email}`}>{site.email}</a></li>
            <li><a className="inline-block py-1.5 underline-offset-4 hover:underline" href={site.mapsHref} target="_blank" rel="noopener noreferrer">Open in Maps</a></li>
          </ul>
        </div>
        <div className="text-sm">
          <h2 className="eyebrow opacity-70">Before you book</h2>
          <ul className="mt-4 space-y-1">
            <li><Link className="inline-block py-1.5 underline-offset-4 hover:underline" href="/availability">Check availability</Link></li>
            <li><Link className="inline-block py-1.5 underline-offset-4 hover:underline" href="/rules">House rules</Link></li>
            <li><Link className="inline-block py-1.5 underline-offset-4 hover:underline" href="/privacy">Privacy notice</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-white/10">
        <p className="mx-auto max-w-6xl px-4 py-5 text-xs opacity-70 md:px-6">© {site.name}</p>
      </div>
    </footer>
  );
}
