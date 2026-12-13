import Image from "next/image";
import { site } from "@/content/site";
import {
  addressLines,
  addressOneLine,
  filled,
  mobiles,
  primaryMobile,
  telHref,
  visible,
} from "@/lib/content";
import { ContactForm } from "./ContactForm";
import { Gallery } from "./Gallery";
import { ArrowIcon, ChatIcon, CheckIcon, ChevronIcon, HighlightIcon, PhoneIcon, PinIcon } from "./Icons";
import { MapEmbed } from "./MapEmbed";

const { business, hero, about, pricing, contact } = site;

function SectionHeader({
  eyebrow,
  heading,
  intro,
  id,
}: {
  eyebrow?: string;
  heading: string;
  intro?: string;
  id: string;
}) {
  return (
    <div className="max-w-2xl">
      {filled(eyebrow) && <p className="eyebrow mb-3">{eyebrow}</p>}
      <h2 id={id} className="h2">
        {heading}
      </h2>
      {filled(intro) && <p className="lede mt-4">{intro}</p>}
    </div>
  );
}

export function Hero() {
  return (
    <section aria-labelledby="hero-heading" className="pt-12 sm:pt-20">
      <div className="container-page">
        <div className="max-w-3xl">
          {filled(business.tagline) && (
            <p className="eyebrow mb-4">
              {business.tagline} · {business.address.district}, {business.address.city}
            </p>
          )}
          <h1
            id="hero-heading"
            className="text-[2.75rem] font-semibold leading-[1.05] tracking-tight sm:text-6xl lg:text-7xl"
          >
            {hero.headline}
          </h1>
          {filled(hero.subline) && <p className="lede mt-5 max-w-2xl">{hero.subline}</p>}
          <div className="mt-8 flex flex-col gap-3 sm:flex-row">
            <a href="#contact" className="btn btn-primary">
              {hero.primaryCta}
            </a>
            {visible.gallery.length > 0 && (
              <a href="#gallery" className="btn btn-secondary">
                {hero.secondaryCta}
              </a>
            )}
          </div>
        </div>
      </div>
      {filled(hero.image.src) && (
        <div className="mt-12 sm:mt-16">
          <Image
            src={hero.image.src}
            alt={hero.image.alt}
            width={2400}
            height={1600}
            sizes="100vw"
            preload
            fetchPriority="high"
            className="aspect-[4/3] max-h-[78vh] w-full object-cover sm:aspect-[16/9] lg:aspect-[21/9]"
          />
        </div>
      )}
    </section>
  );
}

export function Services() {
  if (visible.services.length === 0) return null;
  return (
    <section id="occasions" aria-labelledby="occasions-heading" className="section">
      <div className="container-page">
        <SectionHeader id="occasions-heading" {...site.servicesIntro} />
        <ul className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-3 lg:gap-8">
          {visible.services.map((service) => (
            <li
              key={service.title}
              className="group relative flex flex-col overflow-hidden rounded-card border border-line bg-surface"
            >
              <Image
                src={service.image.src}
                alt={service.image.alt}
                width={1200}
                height={900}
                sizes="(min-width: 1024px) 360px, (min-width: 640px) 50vw, 100vw"
                className="aspect-[4/3] w-full object-cover"
              />
              <div className="flex flex-1 flex-col p-6">
                <h3 className="text-xl font-semibold tracking-tight sm:text-2xl">{service.title}</h3>
                <p className="mt-2 flex-1 text-muted">{service.description}</p>
                <a
                  href="#contact"
                  data-occasion={service.occasion}
                  className="link mt-4 inline-flex min-h-11 items-center gap-2 self-start after:absolute after:inset-0"
                >
                  Check a date
                  <span className="sr-only"> for {service.title.toLowerCase()}</span>
                  <ArrowIcon className="size-5 transition-transform group-hover:translate-x-1" />
                </a>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function Highlights() {
  if (visible.highlights.length === 0) return null;
  return (
    <section aria-labelledby="highlights-heading" className="border-y border-line bg-sunken py-12 sm:py-14">
      <div className="container-page">
        <h2 id="highlights-heading" className="eyebrow text-center font-body">
          {site.highlightsIntro}
        </h2>
        <ul className="mt-8 grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 lg:grid-cols-5">
          {visible.highlights.map((label) => (
            <li
              key={label}
              className="flex flex-col items-center gap-3 text-center last:col-span-2 sm:last:col-span-1"
            >
              <span className="inline-flex size-12 items-center justify-center rounded-full border border-line bg-surface text-accent">
                <HighlightIcon label={label} />
              </span>
              <span className="text-lg font-semibold leading-snug">{label}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function About() {
  if (visible.aboutParagraphs.length === 0) return null;
  return (
    <section id="about" aria-labelledby="about-heading" className="section">
      <div className="container-page grid items-center gap-10 md:grid-cols-2 lg:gap-20">
        {filled(about.image.src) && (
          <Image
            src={about.image.src}
            alt={about.image.alt}
            width={1200}
            height={1500}
            sizes="(min-width: 768px) 45vw, 100vw"
            className="aspect-[4/5] w-full rounded-card object-cover"
          />
        )}
        <div>
          {filled(about.eyebrow) && <p className="eyebrow mb-3">{about.eyebrow}</p>}
          <h2 id="about-heading" className="h2">
            {about.heading}
          </h2>
          <div className="mt-6 space-y-4 text-lg text-muted">
            {visible.aboutParagraphs.map((paragraph) => (
              <p key={paragraph}>{paragraph}</p>
            ))}
            {filled(about.ownerStory) && <p>{about.ownerStory}</p>}
          </div>
          {filled(about.ownerName) && (
            <p className="mt-6 font-heading text-xl font-semibold">{about.ownerName}</p>
          )}
          <a href="#contact" className="btn btn-secondary mt-8">
            {site.nav.cta}
          </a>
        </div>
      </div>
    </section>
  );
}

export function GallerySection() {
  if (visible.gallery.length === 0) return null;
  return (
    <section id="gallery" aria-labelledby="gallery-heading" className="section bg-sunken">
      <div className="container-page">
        <SectionHeader id="gallery-heading" {...site.galleryIntro} />
        <div className="mt-12">
          <Gallery photos={visible.gallery} />
        </div>
      </div>
    </section>
  );
}

export function Pricing() {
  if (visible.tiers.length === 0) return null;
  return (
    <section id="packages" aria-labelledby="packages-heading" className="section">
      <div className="container-page">
        <SectionHeader
          id="packages-heading"
          eyebrow={pricing.eyebrow}
          heading={pricing.heading}
          intro={pricing.intro}
        />
        <ul className="mt-14 grid items-stretch gap-6 lg:grid-cols-3 lg:gap-5">
          {visible.tiers.map((tier) => {
            const hasPrice = filled(tier.price);
            return (
              <li
                key={tier.name}
                className={
                  tier.popular
                    ? "on-accent relative flex flex-col rounded-card bg-accent p-7 text-on-accent shadow-xl shadow-accent/20 sm:p-9 lg:-my-5 lg:py-12"
                    : "relative flex flex-col rounded-card border border-line bg-surface p-7 sm:p-8"
                }
              >
                {tier.popular && (
                  <p className="mb-4 inline-flex self-start rounded-full bg-on-accent px-3 py-1 text-sm font-bold uppercase tracking-wider text-accent">
                    Most popular
                  </p>
                )}
                <h3 className={tier.popular ? "text-3xl font-semibold tracking-tight" : "text-2xl font-semibold tracking-tight"}>
                  {tier.name}
                </h3>
                {filled(tier.forWho) && (
                  <p className={tier.popular ? "mt-2 text-on-accent/90" : "mt-2 text-muted"}>{tier.forWho}</p>
                )}
                <p className={`mt-6 font-heading font-semibold tracking-tight ${hasPrice ? "text-4xl" : "text-xl"}`}>
                  {hasPrice ? tier.price : tier.priceNote}
                </p>
                {hasPrice && filled(tier.priceNote) && (
                  <p className={tier.popular ? "mt-1 text-on-accent/90" : "mt-1 text-muted"}>{tier.priceNote}</p>
                )}
                {tier.bullets.length > 0 && (
                  <ul className={`mt-6 space-y-3 border-t pt-6 ${tier.popular ? "border-on-accent/25" : "border-line"}`}>
                    {tier.bullets.map((bullet) => (
                      <li key={bullet} className="flex gap-3">
                        <CheckIcon className={`mt-0.5 size-5 shrink-0 ${tier.popular ? "" : "text-accent"}`} />
                        <span>{bullet}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="mt-auto pt-8">
                  <a href="#contact" className={`btn w-full ${tier.popular ? "btn-inverse" : "btn-secondary"}`}>
                    {tier.cta}
                  </a>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}

export function Faq() {
  if (visible.faq.length === 0) return null;
  return (
    <section id="faq" aria-labelledby="faq-heading" className="pb-20 sm:pb-28">
      <div className="container-page">
        <div className="mx-auto max-w-3xl">
          <h2 id="faq-heading" className="text-2xl font-semibold tracking-tight sm:text-3xl">
            {site.faqHeading}
          </h2>
          <div className="mt-6 border-t border-line">
            {visible.faq.map((item) => (
              <details key={item.question} className="group border-b border-line">
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 text-lg font-semibold [&::-webkit-details-marker]:hidden">
                  {item.question}
                  <ChevronIcon className="size-5 shrink-0 transition-transform group-open:rotate-180" />
                </summary>
                <p className="pb-5 pr-8 text-muted">{item.answer}</p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

export function Proof() {
  const { testimonials, proofNumber, clientLogos } = visible;
  if (testimonials.length === 0 && !proofNumber && clientLogos.length === 0) return null;
  return (
    <section aria-labelledby="proof-heading" className="section border-y border-line bg-sunken">
      <div className="container-page">
        <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <h2 id="proof-heading" className="h2 max-w-xl">
            {site.proofHeading}
          </h2>
          {proofNumber && (
            <p className="flex items-baseline gap-3">
              <span className="font-heading text-6xl font-semibold tracking-tight text-accent sm:text-7xl">
                {proofNumber.value}
              </span>
              <span className="text-lg font-semibold">{proofNumber.label}</span>
            </p>
          )}
        </div>
        {testimonials.length > 0 && (
          <ul className="mt-12 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
            {testimonials.map((t) => (
              <li key={`${t.name}-${t.quote.slice(0, 24)}`}>
                <figure className="flex h-full flex-col rounded-card border border-line bg-surface p-7">
                  <blockquote className="flex-1 text-lg leading-relaxed">
                    <p>&ldquo;{t.quote}&rdquo;</p>
                  </blockquote>
                  <figcaption className="mt-6 border-t border-line pt-4">
                    <span className="block font-semibold">{t.name}</span>
                    <span className="block text-muted">
                      {[t.occasion, t.date].filter(filled).join(" · ")}
                    </span>
                  </figcaption>
                </figure>
              </li>
            ))}
          </ul>
        )}
        {clientLogos.length > 0 && (
          <ul className="mt-12 flex flex-wrap items-center gap-x-10 gap-y-6">
            {clientLogos.map((logo) => (
              <li key={logo.src}>
                {/* Logos are small files the owner supplies in any shape. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={logo.src} alt={logo.alt} height={40} loading="lazy" className="h-10 w-auto" />
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export function Contact() {
  return (
    <section id="contact" aria-labelledby="contact-heading" className="section">
      <div className="container-page">
        <SectionHeader
          id="contact-heading"
          eyebrow={contact.eyebrow}
          heading={contact.heading}
          intro={contact.subline}
        />
        <div className="mt-12 grid gap-10 lg:grid-cols-[1.1fr_0.9fr] lg:gap-16">
          <ContactForm
            occasions={visible.occasions}
            mobileDisplay={primaryMobile}
            mobileTel={primaryMobile ? telHref(primaryMobile) : ""}
            messengerUrl={business.messengerUrl}
          />

          <div className="space-y-8">
            <div>
              <h3 className="text-xl font-semibold tracking-tight">Call or text</h3>
              <ul className="mt-2">
                {mobiles.map((number) => (
                  <li key={number}>
                    <a href={telHref(number)} className="link inline-flex min-h-11 items-center gap-2 text-lg">
                      <PhoneIcon className="size-5" />
                      {number}
                      <span className="font-normal text-muted no-underline">mobile</span>
                    </a>
                  </li>
                ))}
                {filled(business.landline) && (
                  <li>
                    <a href={telHref(business.landline)} className="link inline-flex min-h-11 items-center gap-2 text-lg">
                      <PhoneIcon className="size-5" />
                      {business.landline}
                      <span className="font-normal text-muted">landline</span>
                    </a>
                  </li>
                )}
              </ul>
              {filled(business.hours) && <p className="mt-2 text-muted">{business.hours}</p>}
            </div>

            <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              {filled(business.messengerUrl) && (
                <a href={business.messengerUrl} target="_blank" rel="noopener noreferrer" className="btn btn-primary">
                  <ChatIcon className="size-5" />
                  Message on Messenger
                </a>
              )}
              {filled(business.facebookUrl) && (
                <a href={business.facebookUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary">
                  Facebook page
                </a>
              )}
              {filled(business.airbnbUrl) && (
                <a href={business.airbnbUrl} target="_blank" rel="noopener noreferrer" className="btn btn-secondary">
                  View on Airbnb
                </a>
              )}
            </div>

            <div>
              <h3 className="text-xl font-semibold tracking-tight">Find us</h3>
              <address className="mt-2 flex gap-2 text-lg not-italic">
                <PinIcon className="mt-1 size-5 shrink-0 text-accent" />
                <span>
                  {addressLines.map((line) => (
                    <span key={line} className="block">
                      {line}
                    </span>
                  ))}
                </span>
              </address>
              <div className="mt-4">
                <MapEmbed address={`${business.name}, ${addressOneLine}`} mapsUrl={business.mapsUrl} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

export function Footer() {
  return (
    <footer className="on-dark bg-dark pb-28 pt-14 text-on-dark md:pb-14">
      <div className="container-page grid gap-10 md:grid-cols-3">
        <div>
          <p className="font-heading text-3xl font-semibold tracking-tight">{business.name}</p>
          {filled(business.tagline) && <p className="mt-1 text-on-dark-muted">{business.tagline}</p>}
        </div>
        <address className="not-italic text-on-dark-muted">
          {addressLines.map((line) => (
            <span key={line} className="block">
              {line}
            </span>
          ))}
        </address>
        <ul>
          {mobiles.map((number) => (
            <li key={number}>
              <a href={telHref(number)} className="inline-flex min-h-11 items-center underline underline-offset-4">
                {number}
              </a>
            </li>
          ))}
          {filled(business.landline) && (
            <li>
              <a href={telHref(business.landline)} className="inline-flex min-h-11 items-center underline underline-offset-4">
                {business.landline}
              </a>
            </li>
          )}
          {filled(business.facebookUrl) && (
            <li>
              <a
                href={business.facebookUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                Facebook
              </a>
            </li>
          )}
          {filled(business.messengerUrl) && (
            <li>
              <a
                href={business.messengerUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center underline underline-offset-4"
              >
                Messenger
              </a>
            </li>
          )}
        </ul>
      </div>
      <div className="container-page mt-10 border-t border-on-dark/15 pt-6 text-on-dark-muted">
        <p>
          © {new Date().getFullYear()} {business.name}
        </p>
      </div>
    </footer>
  );
}
