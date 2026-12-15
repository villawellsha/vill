import Link from "next/link";
import { site } from "@/content/site";
import { BrandMark } from "@/components/icons";
import { brand, hasContact } from "@/lib/brand";

export function Footer() {
  return (
    <footer className="below-fold mt-20 bg-secondary text-secondary-foreground">
      <div className="mx-auto max-w-6xl px-5 py-14 sm:px-6 lg:py-20">
        <div className="grid gap-12 lg:grid-cols-[1.2fr_1fr] lg:gap-20">
          <section aria-labelledby="faq-heading" id="faqs">
            <p className="eyebrow text-secondary-foreground/70">Good to know</p>
            <h2 id="faq-heading" className="mt-2 font-display text-3xl sm:text-4xl">
              Questions, answered
            </h2>
            <div className="mt-6 divide-y divide-secondary-foreground/20 border-y border-secondary-foreground/20">
              {site.faqs.map((faq) => (
                <details key={faq.q} className="group">
                  <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 py-3 text-base font-medium [&::-webkit-details-marker]:hidden">
                    {faq.q}
                    <span aria-hidden className="text-xl leading-none transition-transform duration-200 group-open:rotate-45">
                      +
                    </span>
                  </summary>
                  <p className="pb-5 pr-8 text-[0.95rem] leading-relaxed text-secondary-foreground/85">{faq.a}</p>
                </details>
              ))}
            </div>
          </section>

          <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-1 lg:content-start">
            {/* Contact details and social links appear only once real ones are set in lib/brand.ts. */}
            {hasContact() && (
            <section aria-labelledby="contact-heading">
              <h2 id="contact-heading" className="eyebrow text-secondary-foreground/70">
                Contact
              </h2>
              <ul className="mt-3 space-y-1 text-[0.95rem]">
                {brand.contact.email && (
                <li>
                  <a className="inline-block py-1.5 underline decoration-1 underline-offset-4 hover:no-underline" href={`mailto:${brand.contact.email}`}>
                    {brand.contact.email}
                  </a>
                </li>
                )}
                {brand.contact.mobile && (
                <li>
                  <a className="inline-block py-1.5 underline decoration-1 underline-offset-4 hover:no-underline" href={`tel:${brand.contact.mobile.replace(/\s/g, "")}`}>
                    {brand.contact.mobile}
                  </a>
                </li>
                )}
                {brand.contact.hours && <li className="py-1.5 text-secondary-foreground/75">{brand.contact.hours}</li>}
              </ul>
            </section>
            )}
            {brand.social.length > 0 && (
            <section aria-labelledby="social-heading">
              <h2 id="social-heading" className="eyebrow text-secondary-foreground/70">
                Follow along
              </h2>
              <ul className="mt-3 flex flex-wrap gap-2">
                {brand.social.map((s) => (
                  <li key={s.label}>
                    <a
                      href={s.href}
                      rel="noopener noreferrer"
                      target="_blank"
                      className="inline-flex h-11 items-center rounded-full border border-secondary-foreground/30 px-4 text-sm transition-colors hover:bg-secondary-foreground hover:text-secondary"
                    >
                      {s.label}
                    </a>
                  </li>
                ))}
              </ul>
            </section>
            )}
          </div>
        </div>

        <div className="mt-14 flex flex-col gap-4 border-t border-secondary-foreground/20 pt-8 sm:flex-row sm:items-center sm:justify-between">
          <Link href="/" className="flex items-center gap-2">
            <BrandMark width={24} height={24} />
            <span className="font-display text-xl">{brand.name}</span>
          </Link>
          <p className="text-sm text-secondary-foreground/70">{brand.tagline}.</p>
          <nav aria-label="Footer" className="flex gap-5 text-sm">
            <Link href="/shop" className="py-2 underline-offset-4 hover:underline">
              Shop
            </Link>
            {site.story && (
              <Link href="/#story" className="py-2 underline-offset-4 hover:underline">
                Our story
              </Link>
            )}
          </nav>
        </div>
      </div>
    </footer>
  );
}
