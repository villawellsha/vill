import { Header } from "@/components/Header";
import { MobileBar } from "@/components/MobileBar";
import {
  About,
  Contact,
  Faq,
  Footer,
  GallerySection,
  Hero,
  Highlights,
  Proof,
  Services,
} from "@/components/Sections";
import { Pricing } from "@/components/Packages";
import { site } from "@/content/site";
import { bookingConfigured } from "@/lib/booking";
import { primaryMobile, telHref } from "@/lib/content";
import { getLivePackages } from "@/lib/packages";

// The page is built ahead of time and rebuilt at most every 10 minutes, which
// is how a price changed in the booking system reaches the site with no
// redeploy. With the booking link off, every rebuild gives the same page and
// makes no outbound request.
export const revalidate = 600;

export default async function Home() {
  const live = await getLivePackages();
  return (
    <>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-surface focus:px-4 focus:py-3 focus:font-semibold"
      >
        Skip to content
      </a>
      <div id="top" />
      <Header name={site.business.name} links={site.nav.links} cta={site.nav.cta} />
      <main id="main">
        <Hero />
        <Services />
        <Highlights />
        <About />
        <GallerySection />
        <Pricing live={live} />
        <Faq />
        <Proof />
        <Contact askBookingDetails={bookingConfigured()} />
      </main>
      <Footer />
      <MobileBar
        tel={primaryMobile ? telHref(primaryMobile) : ""}
        messengerUrl={site.business.messengerUrl}
      />
    </>
  );
}
