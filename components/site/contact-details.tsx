import { Mail, MapPin, Phone } from "lucide-react";
import { phones } from "@/lib/site";
import type { Settings } from "@/lib/types";

export function ContactDetails({ settings }: { settings: Settings }) {
  return (
    <ul className="space-y-1">
      {phones(settings).map((p) => (
        <li key={p.display}>
          <a href={p.href} className="flex min-h-11 items-center gap-3 text-lg font-medium underline-offset-4 hover:underline">
            <Phone aria-hidden className="size-5 text-accent" />
            {p.display}
            <span className="text-sm font-normal text-muted-foreground">{p.label}</span>
          </a>
        </li>
      ))}
      <li>
        <a href={`mailto:${settings.email}`} className="flex min-h-11 items-center gap-3 break-all text-lg font-medium underline-offset-4 hover:underline">
          <Mail aria-hidden className="size-5 shrink-0 text-accent" />
          {settings.email}
        </a>
      </li>
      {settings.facebook_url ? (
        <li>
          <a href={settings.facebook_url} target="_blank" rel="noopener noreferrer" className="flex min-h-11 items-center gap-3 text-lg font-medium underline-offset-4 hover:underline">
            <svg aria-hidden viewBox="0 0 24 24" className="size-5 fill-accent">
              <path d="M13.5 21v-7.5h2.6l.4-3h-3V8.6c0-.9.3-1.5 1.6-1.5h1.5V4.4c-.3 0-1.2-.1-2.3-.1-2.3 0-3.8 1.4-3.8 3.9v2.3H8v3h2.5V21h3z" />
            </svg>
            Message us on Facebook
          </a>
        </li>
      ) : null}
      <li className="flex min-h-11 items-start gap-3 pt-2 text-muted-foreground">
        <MapPin aria-hidden className="mt-1 size-5 shrink-0 text-accent" />
        <address className="not-italic">{settings.address}</address>
      </li>
    </ul>
  );
}
