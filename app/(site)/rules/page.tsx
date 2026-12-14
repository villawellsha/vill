import type { Metadata } from "next";
import { HouseRules } from "@/components/site/house-rules";
import { PageIntro, Section } from "@/components/site/section";
import { ButtonLink } from "@/components/ui/button";

export const metadata: Metadata = { title: "House Rules" };

export default function RulesPage() {
  return (
    <>
      <PageIntro eyebrow="Before you book" title="House rules">
        <p>You will be asked to agree to these when you reserve.</p>
      </PageIntro>
      <Section className="max-w-3xl md:py-16">
        <HouseRules />
        <ButtonLink href="/book" size="lg" className="mt-10">Book now</ButtonLink>
      </Section>
    </>
  );
}
