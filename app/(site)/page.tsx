import Image from "next/image";
import { ArrowRight } from "@/components/icons";
import { PackageCard } from "@/components/site/package-card";
import { QuickCheck } from "@/components/site/quick-check";
import { EmptyNote, Section, SectionHeading } from "@/components/site/section";
import { ButtonLink } from "@/components/ui/button";
import { site } from "@/content/site";
import { listPackages } from "@/lib/catalog";
import { addDays, manilaToday } from "@/lib/dates";
import { getDb } from "@/lib/db";
import { getSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const db = await getDb();
  const packages = await listPackages(db, { activeOnly: true });
  const settings = await getSettings(db);
  const today = manilaToday();
  const celebrate = packages.filter((p) => p.group_name === "celebrate");
  const stay = packages.filter((p) => p.group_name === "stay");

  return (
    <>
      {/* Hero */}
      <section className="relative isolate overflow-hidden bg-accent text-white">
        <Image src={site.hero.image} alt={site.hero.imageAlt} fill priority fetchPriority="high" sizes="100vw" quality={60} className="-z-20 object-cover" />
        <div className="absolute inset-0 -z-10 bg-gradient-to-t from-[#1a1410]/85 via-[#1a1410]/45 to-[#1a1410]/25" />
        <div className="mx-auto flex min-h-[34rem] max-w-6xl flex-col justify-end px-4 pb-8 pt-24 md:min-h-[40rem] md:px-6 md:pb-12">
          <p className="eyebrow rise">{site.hero.eyebrow}</p>
          <h1 className="display rise rise-2 mt-4 max-w-3xl text-[2.6rem] md:text-[4.5rem]">{site.hero.title}</h1>
          <p className="rise rise-3 mt-5 max-w-xl text-base text-white/90 md:text-lg">{site.hero.promise}</p>
          <div className="rise rise-3 mt-8 max-w-3xl">
            <QuickCheck packages={packages.map((p) => ({ code: p.code, name: p.name }))} minDate={addDays(today, 1)} maxDate={addDays(today, settings.maxDaysAhead)} />
          </div>
        </div>
      </section>

      {/* Welcome band */}
      <Section className="grid items-center gap-10 md:grid-cols-[1fr_0.8fr] md:gap-16">
        <div>
          <p className="eyebrow text-primary">Welcome</p>
          <h2 className="display mt-3 text-[2rem] md:text-[2.75rem]">{site.welcome.title}</h2>
          {site.welcome.paragraphs.map((p) => (<p key={p} className="mt-5 text-base text-muted-foreground md:text-lg">{p}</p>))}
          <ButtonLink href="/packages" variant="outline" className="mt-8">See all packages <ArrowRight width={16} height={16} /></ButtonLink>
        </div>
        <div className="relative aspect-[6/7] overflow-hidden rounded-t-[10rem] rounded-b-xl bg-secondary">
          <Image src={site.welcome.image} alt={site.welcome.imageAlt} fill sizes="(min-width: 768px) 40vw, 100vw" className="object-cover" />
        </div>
      </Section>

      {packages.length === 0 ? (
        <Section className="pt-0">
          <EmptyNote title="Packages are being prepared">
            <p>There is nothing to book online yet. Please call {site.mobile} and we will help you with your date.</p>
            <ButtonLink href="/contact" className="mt-6">Contact us</ButtonLink>
          </EmptyNote>
        </Section>
      ) : (
        <>
          {celebrate.length > 0 && (
            <div className="border-y border-border bg-muted/60">
              <Section>
                <SectionHeading eyebrow="Celebrate" title={site.groups.celebrate.title + " with us"}><p>{site.groups.celebrate.intro}</p></SectionHeading>
                <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">{celebrate.map((p) => (<PackageCard key={p.id} pkg={p} />))}</div>
              </Section>
            </div>
          )}
          {stay.length > 0 && (
            <Section>
              <SectionHeading eyebrow="Stay" title="Stay for the day, or the night"><p>{site.groups.stay.intro}</p></SectionHeading>
              <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">{stay.map((p) => (<PackageCard key={p.id} pkg={p} />))}</div>
            </Section>
          )}
        </>
      )}

      {/* Occasions and the spaces */}
      <div className="bg-accent text-accent-foreground">
        <Section>
          <div className="grid gap-10 md:grid-cols-[0.9fr_1.1fr] md:gap-16">
            <div>
              <p className="eyebrow opacity-70">Occasions</p>
              <h2 className="display mt-3 text-[2rem] md:text-[2.75rem]">What are you gathering for?</h2>
              <p className="mt-4 opacity-85 md:text-lg">{site.occasionsIntro}</p>
              <ul className="mt-7 flex flex-wrap gap-2">
                {site.occasions.filter((o) => o !== "Other").map((o) => (<li key={o} className="rounded-full border border-white/25 px-4 py-2 text-sm">{o}</li>))}
              </ul>
            </div>
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {site.gallery.map((g) => (
                <li key={g.src} className="relative aspect-[4/5] overflow-hidden rounded-lg bg-white/10">
                  <Image src={g.src} alt={g.alt} fill sizes="(min-width: 768px) 20vw, 50vw" className="object-cover" />
                </li>
              ))}
            </ul>
          </div>
        </Section>
      </div>

      {/* Offers */}
      <Section>
        <SectionHeading eyebrow="Offers" title="Simple terms, no surprises" />
        <div className="mt-10 grid gap-6 md:grid-cols-2">
          {site.offers.map((offer) => (
            <article key={offer.title} className="rounded-xl border border-border bg-card p-6 md:p-8">
              <h3 className="display text-2xl">{offer.title}</h3>
              <p className="mt-3 text-muted-foreground">{offer.body}</p>
            </article>
          ))}
        </div>
        <ButtonLink href="/promos" variant="link" className="mt-6 h-auto px-0">All offers and payment terms</ButtonLink>
      </Section>

      {/* Closing call to action */}
      <div className="border-t border-border bg-secondary">
        <Section className="text-center">
          <h2 className="display mx-auto max-w-2xl text-[2.25rem] md:text-[3.25rem]">{site.closing.title}</h2>
          <p className="mx-auto mt-4 max-w-xl text-muted-foreground md:text-lg">{site.closing.body}</p>
          <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
            <ButtonLink href="/book" size="lg" className="w-full sm:w-auto">Book now</ButtonLink>
            <ButtonLink href="/availability" size="lg" variant="outline" className="w-full sm:w-auto">Check availability</ButtonLink>
          </div>
        </Section>
      </div>
    </>
  );
}
