import type { Metadata } from "next";
import { FormPage } from "@/components/site/form-page";

const TITLE = "Request a custom quote";
const DESCRIPTION =
  "Planning something a standard package does not cover? Tell Villa Wellsha your occasion, date, guest count and budget for a custom quote.";
export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/quote" },
  openGraph: { title: `${TITLE} · Villa Wellsha`, description: DESCRIPTION, url: "/quote" },
  twitter: { card: "summary_large_image", title: `${TITLE} · Villa Wellsha`, description: DESCRIPTION },
};

export default function QuotePage() {
  return (
    <FormPage
      type="quote"
      eyebrow="Custom quote"
      title="Tell us what you are planning"
      lead="Give us the occasion, date, guest count and budget. We will send a quote to your phone."
      asideTitle="Or reach us now"
    />
  );
}
