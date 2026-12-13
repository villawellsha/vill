import { site } from "@/content/site";
import type { PricingTier, Testimonial } from "@/content/types";

/** A field counts as filled when it has text and is not a TODO note. */
export function filled(value: string | undefined | null): value is string {
  if (!value) return false;
  const v = value.trim();
  return v.length > 0 && !/^TODO\b/i.test(v);
}

const b = site.business;

/** "0918 423 2041" -> "+639184232041"; "(02) 7003 5639" -> "+63270035639". */
export function telHref(display: string): string {
  const digits = display.replace(/\D/g, "");
  const intl = digits.startsWith("63") ? digits : `63${digits.replace(/^0/, "")}`;
  return `tel:+${intl}`;
}

export function intlPhone(display: string): string {
  return telHref(display).replace("tel:", "");
}

export const addressLines = [
  [b.address.street, b.address.subdivision].filter(filled).join(", "),
  [b.address.district, b.address.city, b.address.postalCode].filter(filled).join(", "),
].filter(filled);

export const addressOneLine = addressLines.join(", ");

export const mobiles = b.mobile.filter(filled);
export const primaryMobile = mobiles[0] ?? "";

/** Everything below is what the page is allowed to render. */
export const visible = {
  services: site.services.filter((s) => filled(s.title) && filled(s.description)),
  highlights: site.highlights.filter(filled),
  aboutParagraphs: site.about.paragraphs.filter(filled),
  gallery: site.gallery.filter((p) => filled(p.src) && filled(p.alt)),
  tiers: site.pricing.tiers
    .filter((t) => filled(t.name))
    .map<PricingTier>((t) => ({ ...t, bullets: t.bullets.filter(filled) })),
  faq: site.faq.filter((f) => filled(f.question) && filled(f.answer)),
  testimonials: site.testimonials.filter(
    (t: Testimonial) => !t.sample && filled(t.quote) && filled(t.name),
  ),
  proofNumber:
    filled(site.proofNumber.value) && filled(site.proofNumber.label)
      ? site.proofNumber
      : null,
  clientLogos: site.clientLogos.filter((l) => filled(l.src) && filled(l.alt)),
  occasions: site.contact.occasions.filter(filled),
};

export const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "http://localhost:3000").replace(
  /\/+$/,
  "",
);
