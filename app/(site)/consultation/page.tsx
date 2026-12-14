import type { Metadata } from "next";
import { FormPage } from "@/components/site/form-page";

const TITLE = "Book a free consultation";
const DESCRIPTION =
  "Visit Villa Wellsha or take a call with the host before you book. Free, with no commitment. Pick your preferred day and time.";
export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/consultation" },
  openGraph: { title: `${TITLE} · Villa Wellsha`, description: DESCRIPTION, url: "/consultation" },
  twitter: { card: "summary_large_image", title: `${TITLE} · Villa Wellsha`, description: DESCRIPTION },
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
