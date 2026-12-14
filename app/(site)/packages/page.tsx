import type { Metadata } from "next";
import { PackageCard } from "@/components/site/package-card";
import { EmptyNote, PageIntro, Section, SectionHeading } from "@/components/site/section";
import { ButtonLink } from "@/components/ui/button";
import { site } from "@/content/site";
import { listPackages } from "@/lib/catalog";
import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Stay & Celebrate", description: "Packages, time slots and prices at Villa Wellsha." };

export default async function PackagesPage() {
  const packages = await listPackages(await getDb(), { activeOnly: true });
  const groups = (["celebrate", "stay"] as const).map((key) => ({ key, ...site.groups[key], items: packages.filter((p) => p.group_name === key) }));
  return (
    <>
      <PageIntro eyebrow="Packages" title="Stay & Celebrate">
        <p>Every package lists its time slots, the spaces it reserves and its exact price.</p>
      </PageIntro>
      {packages.length === 0 ? (
        <Section>
          <EmptyNote title="Packages are being prepared">
            <p>There is nothing to book online yet. Please call {site.mobile} and we will help you with your date.</p>
            <ButtonLink href="/contact" className="mt-6">Contact us</ButtonLink>
          </EmptyNote>
        </Section>
      ) : (
        groups.filter((g) => g.items.length > 0).map((group) => (
          <Section key={group.key} className="md:py-16">
            <SectionHeading eyebrow={group.key === "celebrate" ? "Halls" : "Rooms"} title={group.title}><p>{group.intro}</p></SectionHeading>
            <div className="mt-10 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">{group.items.map((p) => (<PackageCard key={p.id} pkg={p} />))}</div>
          </Section>
        ))
      )}
    </>
  );
}
