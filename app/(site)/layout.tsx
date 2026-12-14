import { SiteFooter } from "@/components/site/footer";
import { SiteHeader } from "@/components/site/header";
import { StickyCta } from "@/components/site/sticky-cta";
import { getSettings } from "@/lib/site";

// Every public page reads live data (availability, content, settings).
export const dynamic = "force-dynamic";

export default async function SiteLayout({ children }: { children: React.ReactNode }) {
  const settings = await getSettings();
  return (
    <>
      <SiteHeader />
      <main id="main" className="flex-1">
        {children}
      </main>
      <SiteFooter settings={settings} />
      <StickyCta />
    </>
  );
}
