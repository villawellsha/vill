// The shape of content/site.ts. You do not need to edit this file.

export type ImageRef = {
  /** Path inside the public folder, for example "/photos/hero.jpg". */
  src: string;
  /** One sentence describing the photo for people who cannot see it. */
  alt: string;
};

export type Service = {
  title: string;
  description: string;
  /** Must match one of the entries in contact.occasions. */
  occasion: string;
  image: ImageRef;
};

export type GalleryPhoto = ImageRef & { caption?: string };

export type PricingTier = {
  name: string;
  forWho: string;
  /** Leave "" until you have a real price, for example "₱12,000". */
  price: string;
  /** Shown instead of a price while the price is empty. */
  priceNote: string;
  bullets: string[];
  cta: string;
  popular: boolean;
};

export type FaqItem = { question: string; answer: string };

export type Testimonial = {
  quote: string;
  /** Full name, or first name and initial ("Maria S."). */
  name: string;
  occasion: string;
  /** For example "March 2026". */
  date?: string;
  /** Never set this on a real review. A sample fails `npm run check`. */
  sample?: boolean;
};

export type SectionIntro = { eyebrow: string; heading: string; intro: string };

export type SiteContent = {
  business: {
    name: string;
    tagline: string;
    address: {
      street: string;
      subdivision: string;
      district: string;
      city: string;
      /** Leave "" if you do not want a postal code shown. */
      postalCode: string;
    };
    mobile: string[];
    landline: string;
    email: string;
    facebookUrl: string;
    messengerUrl: string;
    airbnbUrl: string;
    mapsUrl: string;
    hours: string;
    geo: { lat: string; lng: string };
  };
  nav: { links: { label: string; href: string }[]; cta: string };
  hero: {
    headline: string;
    subline: string;
    primaryCta: string;
    secondaryCta: string;
    image: ImageRef;
  };
  servicesIntro: SectionIntro;
  services: Service[];
  highlightsIntro: string;
  highlights: string[];
  about: {
    eyebrow: string;
    heading: string;
    paragraphs: string[];
    /** Leave "" until you want your name shown. */
    ownerName: string;
    /** Leave "" until you want to tell your own story, in your own words. */
    ownerStory: string;
    image: ImageRef;
  };
  galleryIntro: SectionIntro;
  gallery: GalleryPhoto[];
  pricing: SectionIntro & { tiers: PricingTier[] };
  faqHeading: string;
  faq: FaqItem[];
  proofHeading: string;
  testimonials: Testimonial[];
  proofNumber: { value: string; label: string };
  /** Optional logos of companies that have booked. Leave empty to hide. */
  clientLogos: ImageRef[];
  contact: {
    eyebrow: string;
    heading: string;
    subline: string;
    occasions: string[];
  };
  seo: { title: string; description: string; ogImage: string };
};
