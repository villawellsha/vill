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
  Pricing,
  Proof,
  Services,
} from "@/components/Sections";
import { site } from "@/content/site";
import { primaryMobile, telHref } from "@/lib/content";

export default function Home() {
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
        <Pricing />
        <Faq />
        <Proof />
        <Contact />
      </main>
      <Footer />
      <MobileBar
        tel={primaryMobile ? telHref(primaryMobile) : ""}
        messengerUrl={site.business.messengerUrl}
      />
    </>
  );
}
