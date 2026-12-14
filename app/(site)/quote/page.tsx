import type { Metadata } from "next";
import { FormPage } from "@/components/site/form-page";

export const metadata: Metadata = {
  title: "Request a custom quote",
  description: "Planning something a standard package does not cover? Tell Villa Wellsha your occasion, date, guest count and budget for a custom quote.",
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
