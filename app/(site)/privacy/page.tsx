import type { Metadata } from "next";
import { PageIntro, Section } from "@/components/site/section";
import { site } from "@/content/site";

export const metadata: Metadata = { title: "Privacy Notice" };

export default function PrivacyPage() {
  return (
    <>
      <PageIntro eyebrow="Your details" title="Privacy notice"><p>{site.privacy.intro}</p></PageIntro>
      <Section className="max-w-3xl space-y-10 md:py-16">
        {site.privacy.sections.map((s) => (
          <section key={s.title}>
            <h2 className="display text-2xl md:text-3xl">{s.title}</h2>
            <p className="mt-3 text-muted-foreground">{s.body}</p>
          </section>
        ))}
        <p className="rounded-xl border border-border bg-card p-5 text-sm">
          {site.name}, {site.address}. <a className="font-semibold text-primary underline underline-offset-4" href={site.mobileHref}>{site.mobile}</a>
          {" · "}
          <a className="break-all font-semibold text-primary underline underline-offset-4" href={`mailto:${site.email}`}>{site.email}</a>
        </p>
      </Section>
    </>
  );
}
