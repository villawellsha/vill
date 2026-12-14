import type { Settings } from "@/lib/types";

export function siteUrl(): string {
  return (process.env.SITE_URL || "http://localhost:3000").replace(/\/$/, "");
}

function intlPhone(display: string): string {
  const d = display.replace(/\D/g, "");
  return d.startsWith("0") ? `+63${d.slice(1)}` : `+${d}`;
}

/** schema.org EventVenue + LodgingBusiness for the homepage. */
export function venueJsonLd(s: Settings) {
  const url = siteUrl();
  const shared = {
    name: "Villa Wellsha",
    url,
    image: `${url}/opengraph-image`,
    address: {
      "@type": "PostalAddress",
      streetAddress: "Lot 8, 107 Morena St., Villa Verde Subd., Novaliches",
      addressLocality: "Quezon City",
      addressCountry: "PH",
    },
    telephone: [s.mobile_1, s.mobile_2, s.landline].filter((p) => p.trim()).map(intlPhone),
    email: s.email,
    sameAs: [s.facebook_url, s.airbnb_url].filter(Boolean),
  };
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "EventVenue",
        "@id": `${url}/#venue`,
        description:
          "Private event place for birthday parties, baptisms, weddings, family reunions and corporate meetings. One booking at a time.",
        ...shared,
      },
      {
        "@type": "LodgingBusiness",
        "@id": `${url}/#stay`,
        description: "Airbnb-style overnight stays with exclusive use of the whole villa.",
        ...shared,
      },
    ],
  };
}
