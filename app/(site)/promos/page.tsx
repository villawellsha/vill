import type { Metadata } from "next";
import { PageIntro, Section } from "@/components/site/section";
import { ButtonLink } from "@/components/ui/button";
import { site } from "@/content/site";

export const metadata: Metadata = { title: "Offers" };

export default function PromosPage() {
  return (
    <>
      <PageIntro eyebrow="Offers" title="Offers and payment terms">
        <p>{site.offersNote}</p>
      </PageIntro>
      <Section className="md:py-16">
        <div className="grid gap-6 md:grid-cols-2">
          {site.offers.map((offer) => (
            <article key={offer.title} className="rounded-xl border border-border bg-card p-6 md:p-8">
              <h2 className="display text-2xl md:text-3xl">{offer.title}</h2>
              <p className="mt-3 text-muted-foreground">{offer.body}</p>
            </article>
          ))}
        </div>
        <h2 className="display mt-14 text-2xl md:text-3xl">Payment terms</h2>
        <ul className="mt-4 max-w-2xl list-disc space-y-2 pl-5 text-muted-foreground marker:text-primary">
          {site.paymentTerms.map((term) => (<li key={term}>{term}</li>))}
        </ul>
        <div className="mt-10 flex flex-col gap-3 sm:flex-row">
          <ButtonLink href="/packages" size="lg">See packages and prices</ButtonLink>
          <ButtonLink href="/availability" size="lg" variant="outline">Check availability</ButtonLink>
        </div>
      </Section>
    </>
  );
}
