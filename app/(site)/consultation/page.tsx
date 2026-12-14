import type { Metadata } from "next";
import { FormPage } from "@/components/site/form-page";

export const metadata: Metadata = {
  title: "Book a free consultation",
  description: "Visit Villa Wellsha or take a call with the host before you book. Free, with no commitment. Pick your preferred day and time.",
};

export default function ConsultationPage() {
  return (
    <FormPage
      type="consultation"
      eyebrow="Free consultation"
      title="See the place before you decide"
      lead="Visit the villa or take a call. Pick a day and time; we will confirm by text."
      asideTitle="Or reach us now"
    />
  );
}
