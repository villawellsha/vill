import type { Metadata } from "next";
import { Mail, Phone, Pin } from "@/components/icons";
import { PageIntro, Section } from "@/components/site/section";
import { ButtonLink } from "@/components/ui/button";
import { site } from "@/content/site";

export const metadata: Metadata = { title: "Contact" };

export default function ContactPage() {
  const card = "flex flex-col rounded-xl border border-border bg-card p-6";
  return (
    <>
      <PageIntro eyebrow="Contact" title="Talk to us">
        <p>For same-day bookings, changes to a booking, or any question before you reserve.</p>
      </PageIntro>
      <Section className="md:py-16">
        <div className="grid gap-5 md:grid-cols-3">
          <div className={card}>
            <Phone className="text-primary" width={26} height={26} />
            <h2 className="mt-4 text-sm font-semibold text-muted-foreground">Mobile</h2>
            <p className="tabular display mt-1 text-2xl">{site.mobile}</p>
            <a href={site.mobileHref} className="mt-auto inline-flex h-12 items-center justify-center rounded-full bg-primary px-5 font-semibold text-primary-foreground hover:bg-primary/90 [margin-top:1.5rem]">Tap to call</a>
          </div>
          <div className={card}>
            <Mail className="text-primary" width={26} height={26} />
            <h2 className="mt-4 text-sm font-semibold text-muted-foreground">Email</h2>
            <p className="mt-1 break-all text-lg font-semibold">{site.email}</p>
            <a href={`mailto:${site.email}`} className="mt-auto inline-flex h-12 items-center justify-center rounded-full border border-input bg-card px-5 font-semibold hover:bg-muted [margin-top:1.5rem]">Send an email</a>
          </div>
          <div className={card}>
            <Pin className="text-primary" width={26} height={26} />
            <h2 className="mt-4 text-sm font-semibold text-muted-foreground">Address</h2>
            <address className="mt-1 not-italic font-semibold">{site.address}</address>
            <a href={site.mapsHref} target="_blank" rel="noopener noreferrer" className="mt-auto inline-flex h-12 items-center justify-center rounded-full border border-input bg-card px-5 font-semibold hover:bg-muted [margin-top:1.5rem]">Open in Maps</a>
          </div>
        </div>
        <div className="mt-10 flex flex-col gap-3 sm:flex-row">
          <ButtonLink href="/availability" size="lg">Check availability</ButtonLink>
          <ButtonLink href="/rules" size="lg" variant="outline">Read the house rules</ButtonLink>
        </div>
      </Section>
    </>
  );
}
