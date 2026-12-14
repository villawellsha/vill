import Link from "next/link";
import { phones } from "@/lib/site";
import type { Settings } from "@/lib/types";

export function SiteFooter({ settings }: { settings: Settings }) {
  return (
    <footer className="mt-auto border-t bg-primary text-primary-foreground">
      <div className="container-page grid gap-10 py-14 md:grid-cols-3">
        <div>
          <p className="font-display text-lg font-bold uppercase tracking-[0.22em]">Villa Wellsha</p>
          <p className="mt-2 text-primary-foreground/75">Event place and Airbnb</p>
          <address className="mt-4 not-italic text-primary-foreground/75">{settings.address}</address>
        </div>
        <div>
          <p className="font-semibold">Call or message</p>
          <ul className="mt-2">
            {phones(settings).map((p) => (
              <li key={p.display}>
                <a href={p.href} className="flex min-h-11 items-center underline-offset-4 hover:underline">
                  {p.display} <span className="ml-2 text-sm text-primary-foreground/60">{p.label}</span>
                </a>
              </li>
            ))}
            <li>
              <a href={`mailto:${settings.email}`} className="flex min-h-11 items-center break-all underline-offset-4 hover:underline">
                {settings.email}
              </a>
            </li>
          </ul>
        </div>
        <nav aria-label="Footer">
          <p className="font-semibold">Explore</p>
          <ul className="mt-2">
            {[
              ["/book", "Check your date"],
              ["/packages", "Packages and rates"],
              ["/gallery", "Gallery"],
              ["/contact", "Contact"],
            ].map(([href, label]) => (
              <li key={href}>
                <Link href={href} className="flex min-h-11 items-center underline-offset-4 hover:underline">
                  {label}
                </Link>
              </li>
            ))}
            {settings.facebook_url ? (
              <li>
                <a href={settings.facebook_url} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center underline-offset-4 hover:underline">
                  Facebook
                </a>
              </li>
            ) : null}
            {settings.airbnb_url ? (
              <li>
                <a href={settings.airbnb_url} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center underline-offset-4 hover:underline">
                  Also on Airbnb
                </a>
              </li>
            ) : null}
          </ul>
        </nav>
      </div>
      <div className="border-t border-primary-foreground/15">
        <p className="container-page py-5 pb-24 text-sm text-primary-foreground/60 md:pb-5">
          © {new Date().getFullYear()} Villa Wellsha, Novaliches, Quezon City. Photos marked illustrative are stock images from Unsplash and do not show the
          villa itself; message us for current photos.
        </p>
      </div>
    </footer>
  );
}
