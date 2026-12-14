import type { Metadata } from "next";
import Link from "next/link";
import { BedDouble, Briefcase, Cake, Check, Droplets, Heart, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ContactDetails } from "@/components/site/contact-details";
import { Img } from "@/components/site/img";
import { InquiryForm } from "@/components/site/inquiry-form";
import { Reveal } from "@/components/site/reveal";
import { Eyebrow, Illustrative, PlaceholderTag, Section, SectionHeading } from "@/components/site/section";
import { issueFormToken } from "@/lib/form-token";
import { getContent, getSettings, publicList, publicReviews, publicStats, publicText } from "@/lib/site";
import { venueJsonLd } from "@/lib/seo";
import { occasionLabel } from "@/lib/types";

const TITLE = "Villa Wellsha — private event place and Airbnb in Novaliches, Quezon City";
const DESCRIPTION =
  "Book the whole villa for birthdays, baptisms, weddings, reunions, corporate meetings or an overnight stay. One booking at a time. Check your date online.";
export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: { title: TITLE, description: DESCRIPTION, url: "/", type: "website" },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
};

const OCCASION_CARDS = [
  { slug: "birthday", img: "/images/stock/birthday.jpg", title: "Birthdays", line: "From a first birthday to a 70th, with room for the whole clan.", Icon: Cake, href: "/packages?occasion=birthday" },
  { slug: "baptism", img: "/images/stock/baptism.jpg", title: "Baptisms", line: "A calm reception after church, close to home.", Icon: Droplets, href: "/packages?occasion=baptism" },
  { slug: "wedding", img: "/images/stock/wedding.jpg", title: "Weddings", line: "Ceremony and reception in one private place.", Icon: Heart, href: "/packages?occasion=wedding" },
  { slug: "reunion", img: "/images/stock/reunion.jpg", title: "Family Reunions", line: "Everyone under one roof, with no strangers at the next table.", Icon: Users, href: "/packages?occasion=reunion" },
  { slug: "corporate", img: "/images/stock/corporate.jpg", title: "Corporate Meetings", line: "A quiet off-site for planning days and trainings.", Icon: Briefcase, href: "/packages?occasion=corporate" },
  { slug: "stay", img: "/images/stock/stay.jpg", title: "Overnight Stays", line: "The whole house for the night, Airbnb-style.", Icon: BedDouble, href: "/packages?kind=stay" },
];

const TIERS = [
  {
    name: "Get Started",
    forWho: "You know your date and a standard package fits.",
    bullets: ["See live availability for your date", "Only packages that fit your guest count", "Total and deposit shown before you send", "We confirm within 24 hours"],
    cta: "Check your date",
    href: "/book",
    popular: false,
  },
  {
    name: "Book a Free Consultation",
    forWho: "You want to see the place or talk it through first.",
    bullets: ["Visit the villa or take a call, your choice", "Pick the day and time that suit you", "Walk the space with the host", "Ask about set-up, food and timing", "No cost and no commitment"],
    cta: "Book a free consultation",
    href: "/consultation",
    popular: true,
  },
  {
    name: "Request a Custom Quote",
    forWho: "Your event does not fit a standard package.",
    bullets: ["Tell us the occasion, date and guest count", "Share your budget range", "Unusual hours or set-ups considered", "A written quote sent to your phone"],
    cta: "Request a quote",
    href: "/quote",
    popular: false,
  },
];

export default async function HomePage() {
  const settings = await getSettings();
  const about = await getContent("about");
  const faqs = (await getContent("faqs")).filter((f) => f.q && f.a);
  const badges = (await getContent("badges")).filter(Boolean);
  const location = await getContent("location");
  const gallery = await getContent("gallery");
  const hero = await getContent("hero_image");
  const reviews = await publicReviews();
  const stats = await publicStats();
  const aboutBody = publicText(about.body);
  const aboutHost = publicText(about.host);
  const included = publicList(about.included);
  const directions = publicText(location.directions);
  const parking = publicText(location.parking);
  const hasProof = reviews.length > 0 || stats.length > 0 || badges.length > 0;
  const mapQuery = location.map_query || settings.address;

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(venueJsonLd(settings)).replace(/</g, "\\u003c") }} />
      {/* a. Hero */}
      <section className="relative isolate overflow-hidden bg-primary text-primary-foreground">
        <Img src={hero} alt="A villa pool lit at dusk, illustrating an evening event" fill priority sizes="100vw" className="-z-20 object-cover" />
        <div aria-hidden className="absolute inset-0 -z-10 bg-gradient-to-t from-[#061a33]/90 via-[#061a33]/45 to-[#061a33]/25" />
        <div className="container-page flex min-h-[70svh] flex-col justify-end pb-10 pt-28 md:min-h-[78svh] md:pb-16">
          <p className="mb-4 text-sm font-bold uppercase tracking-[0.2em] text-white/90">Stay grand. Celebrate bigger. · Novaliches, Quezon City</p>
          <h1 className="max-w-4xl text-[2.1rem] font-semibold leading-[1.08] tracking-tight text-white sm:text-5xl md:text-6xl">
            At Villa Wellsha, your party gets the whole villa to itself.
          </h1>
          <p className="mt-5 max-w-2xl text-lg text-white/90 md:text-xl">
            We take one booking at a time for birthdays, baptisms, weddings, reunions, company meetings and overnight stays. Pick your date below.
            You see the total and the deposit before you send anything, and the host replies within 24 hours.
          </p>
          <form action="/book" method="get" className="mt-8 grid gap-3 rounded-md bg-white p-4 text-foreground shadow-2xl sm:grid-cols-2 lg:grid-cols-[1.2fr_1fr_0.8fr_auto] lg:items-end lg:p-5">
            <label className="block">
              <span className="mb-1 block text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">Booking type</span>
              <select name="kind" defaultValue="event" className="h-12 w-full rounded-md border border-input bg-white px-3 text-base">
                <option value="event">Event</option>
                <option value="stay">Overnight stay</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">Date</span>
              <input type="date" name="date" className="h-12 w-full rounded-md border border-input bg-white px-3 text-base" />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-bold uppercase tracking-[0.14em] text-muted-foreground">Guests</span>
              <input type="number" name="pax" min={1} max={500} inputMode="numeric" placeholder="e.g. 40" className="h-12 w-full rounded-md border border-input bg-white px-3 text-base" />
            </label>
            <Button type="submit" variant="accent" size="lg" className="h-12 w-full sm:col-span-2 lg:col-span-1 lg:w-auto">
              Check availability
            </Button>
          </form>
          <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-1 text-white/90">
            {settings.facebook_url ? (
              <a href={settings.facebook_url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4">
                Message us on Facebook
              </a>
            ) : null}
            {settings.airbnb_url ? (
              <a href={settings.airbnb_url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center underline underline-offset-4">
                Also on Airbnb
              </a>
            ) : null}
          </div>
        </div>
        {hero.startsWith("/images/stock/") ? <Illustrative /> : null}
      </section>

      {/* b. Occasions */}
      <Section id="occasions">
        <Reveal>
          <Eyebrow>What we host</Eyebrow>
          <SectionHeading>Six occasions. One private venue.</SectionHeading>
        </Reveal>
        <ul className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {OCCASION_CARDS.map(({ slug, title, line, Icon, href, img }) => (
            <li key={slug}>
              <Link href={href} className="group flex h-full flex-col overflow-hidden rounded-md border bg-card transition-shadow hover:shadow-xl">
                <span className="relative block aspect-[3/2] overflow-hidden bg-muted">
                  <Img src={img} alt={`Illustrative photo for ${title.toLowerCase()}`} fill sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw" className="object-cover transition-transform duration-500 group-hover:scale-[1.04] motion-reduce:transition-none" />
                  <Illustrative />
                </span>
                <span className="flex flex-1 flex-col p-6">
                  <Icon aria-hidden className="size-6 text-accent" strokeWidth={1.75} />
                  <h3 className="mt-3 text-2xl font-semibold text-primary">{title}</h3>
                  <span className="mt-2 block text-muted-foreground">{line}</span>
                  <span className="mt-auto block pt-5 font-semibold text-accent">
                    See packages <span aria-hidden className="inline-block transition-transform group-hover:translate-x-1">→</span>
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </Section>

      {/* c. About */}
      {about.heading || aboutBody ? (
        <Section id="about" tone="muted">
          <div className="grid items-center gap-10 md:grid-cols-2 md:gap-16">
            <Reveal>
              <Eyebrow>The place</Eyebrow>
              <SectionHeading>{about.heading || "About Villa Wellsha"}</SectionHeading>
              {aboutBody.split("\n\n").map((p) => (
                <p key={p} className="mt-5 text-lg text-muted-foreground">
                  {p}
                </p>
              ))}
              {aboutHost ? (
                <p className="mt-5 border-l-2 border-accent pl-4 text-lg">
                  <span className="font-semibold">Your host. </span>
                  {aboutHost}
                </p>
              ) : null}
              {included.length ? (
                <ul className="mt-6 space-y-2">
                  {included.map((item) => (
                    <li key={item} className="flex gap-3">
                      <Check aria-hidden className="mt-1 size-5 shrink-0 text-accent" />
                      {item}
                    </li>
                  ))}
                </ul>
              ) : null}
              <Button asChild variant="outline" className="mt-8">
                <Link href="/packages">See packages and rates</Link>
              </Button>
            </Reveal>
            {gallery[0] ? (
              <Reveal className="relative aspect-[4/3] overflow-hidden rounded-lg bg-card">
                <Img src={gallery[0].src} alt={gallery[0].alt} fill sizes="(min-width: 768px) 50vw, 100vw" className="object-cover" />
                {gallery[0].src.startsWith("/images/stock/") ? <Illustrative /> : null}
              </Reveal>
            ) : null}
          </div>
        </Section>
      ) : null}

      {/* d. Proof band: collapses when there is nothing real to show */}
      {hasProof ? (
        <Section id="proof" tone="dark" className="py-14 md:py-20">
          <h2 className="sr-only">Why guests trust Villa Wellsha</h2>
          {stats.length ? (
            <dl className="grid gap-8 text-center sm:grid-cols-3">
              {stats.map((s) => (
                <div key={s.label}>
                  <dd className="font-display text-5xl font-medium">{s.value}</dd>
                  <dt className="mt-2 text-primary-foreground/75">
                    {s.label} {s.is_placeholder ? <PlaceholderTag /> : null}
                  </dt>
                </div>
              ))}
            </dl>
          ) : null}
          {reviews.length ? (
            <ul className={`grid gap-5 md:grid-cols-3 ${stats.length ? "mt-12" : ""}`}>
              {reviews.slice(0, 3).map((r) => (
                <li key={r.id} className="rounded-lg border border-primary-foreground/15 bg-primary-foreground/5 p-6">
                  <p aria-label={`${r.rating} out of 5 stars`} className="tracking-widest text-accent-soft">
                    {"★".repeat(r.rating)}
                    <span className="opacity-30">{"★".repeat(5 - r.rating)}</span>
                  </p>
                  <blockquote className="mt-3 text-lg">“{r.text}”</blockquote>
                  <p className="mt-4 text-primary-foreground/75">
                    {r.guest_name}
                    {r.occasion ? ` · ${occasionLabel(r.occasion)}` : ""} {r.is_placeholder ? <PlaceholderTag /> : null}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
          {badges.length ? (
            <ul className={`flex flex-wrap justify-center gap-x-8 gap-y-3 ${stats.length || reviews.length ? "mt-12" : ""}`}>
              {badges.map((b) => (
                <li key={b} className="flex items-center gap-2 text-lg font-medium">
                  <Check aria-hidden className="size-5 text-accent-soft" />
                  {b}
                </li>
              ))}
            </ul>
          ) : null}
        </Section>
      ) : null}

      {/* e. Ways to book */}
      <Section id="ways-to-book">
        <Reveal className="max-w-2xl">
          <Eyebrow>Ways to book</Eyebrow>
          <SectionHeading>Three ways to lock in your date</SectionHeading>
          <p className="mt-4 text-lg text-muted-foreground">Choose by how sure you are. Starting costs nothing.</p>
        </Reveal>
        <div className="mt-12 grid gap-6 lg:grid-cols-3 lg:items-stretch">
          {TIERS.map((t) => (
            <div
              key={t.name}
              className={
                t.popular
                  ? "relative flex flex-col rounded-lg border-2 border-accent bg-card p-7 shadow-xl lg:-my-4 lg:p-9"
                  : "flex flex-col rounded-lg border bg-card p-7"
              }
            >
              {t.popular ? (
                <p className="absolute -top-3.5 left-7 rounded-full bg-accent px-3 py-1 text-sm font-semibold text-accent-foreground">Most popular</p>
              ) : null}
              <h3 className="text-2xl font-medium">{t.name}</h3>
              <p className="mt-2 min-h-12 text-muted-foreground">{t.forWho}</p>
              <ul className="my-6 space-y-3">
                {t.bullets.map((b) => (
                  <li key={b} className="flex gap-3">
                    <Check aria-hidden className="mt-1 size-5 shrink-0 text-accent" />
                    {b}
                  </li>
                ))}
              </ul>
              <Button asChild variant={t.popular ? "accent" : "outline"} size={t.popular ? "lg" : "default"} className="mt-auto w-full whitespace-normal text-center">
                <Link href={t.href}>{t.cta}</Link>
              </Button>
            </div>
          ))}
        </div>
      </Section>

      {/* f. FAQ */}
      {faqs.length ? (
        <Section id="faq" tone="muted">
          <div className="grid gap-10 md:grid-cols-[1fr_2fr] md:gap-16">
            <div>
              <Eyebrow>Before you ask</Eyebrow>
              <SectionHeading>Straight answers</SectionHeading>
              <p className="mt-4 text-lg text-muted-foreground">
                Something else?{" "}
                <Link href="/contact" className="text-accent underline underline-offset-4">
                  Send us a message
                </Link>
                .
              </p>
            </div>
            <div className="divide-y rounded-lg border bg-card">
              {faqs.map((f) => (
                <details key={f.q} className="group">
                  <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 text-lg font-semibold [&::-webkit-details-marker]:hidden">
                    {f.q}
                    <span aria-hidden className="text-2xl text-accent transition-transform group-open:rotate-45 motion-reduce:transition-none">
                      +
                    </span>
                  </summary>
                  <p className="px-5 pb-5 text-muted-foreground">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </Section>
      ) : null}

      {/* g. Location */}
      <Section id="location">
        <div className="grid gap-10 md:grid-cols-2 md:gap-16">
          <div>
            <Eyebrow>Location</Eyebrow>
            <SectionHeading>Inside Villa Verde, Novaliches</SectionHeading>
            <address className="mt-5 text-lg not-italic">{settings.address}</address>
            {directions ? (
              <>
                <h3 className="mt-7 font-sans text-base font-semibold">How to get there</h3>
                <p className="mt-1 text-muted-foreground">{directions}</p>
              </>
            ) : null}
            {parking ? (
              <>
                <h3 className="mt-5 font-sans text-base font-semibold">Parking</h3>
                <p className="mt-1 text-muted-foreground">{parking}</p>
              </>
            ) : null}
            <Button asChild variant="outline" className="mt-7">
              <a href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(mapQuery)}`} target="_blank" rel="noopener noreferrer">
                Open in Google Maps
              </a>
            </Button>
          </div>
          <div className="aspect-[4/3] overflow-hidden rounded-lg border bg-muted">
            <iframe
              title="Map showing Villa Wellsha in Novaliches, Quezon City"
              src={`https://www.google.com/maps?q=${encodeURIComponent(mapQuery)}&output=embed`}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              className="size-full border-0"
            />
          </div>
        </div>
      </Section>

      {/* h. Contact */}
      <Section id="contact" tone="muted">
        <div className="grid gap-10 md:grid-cols-2 md:gap-16">
          <div>
            <Eyebrow>Contact</Eyebrow>
            <SectionHeading>Talk to the host</SectionHeading>
            <p className="mb-6 mt-4 text-lg text-muted-foreground">Call, message or leave a note. The host answers, not a bot.</p>
            <ContactDetails settings={settings} />
          </div>
          <div className="rounded-lg border bg-card p-6 md:p-8">
            <InquiryForm type="message" token={issueFormToken()} />
          </div>
        </div>
      </Section>
    </>
  );
}
