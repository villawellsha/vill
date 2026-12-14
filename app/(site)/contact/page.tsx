import type { Metadata } from "next";
import { FormPage } from "@/components/site/form-page";

const TITLE = "Contact";
const DESCRIPTION =
  "Call, message or email Villa Wellsha in Novaliches, Quezon City. Phones, Facebook and a contact form answered by the host.";
export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/contact" },
  openGraph: { title: `${TITLE} · Villa Wellsha`, description: DESCRIPTION, url: "/contact" },
  twitter: { card: "summary_large_image", title: `${TITLE} · Villa Wellsha`, description: DESCRIPTION },
};

export default function ContactPage() {
  return <FormPage type="message" eyebrow="Contact" title="Talk to the host" lead="Ask about dates, rates or the place. The host answers, not a bot." asideTitle="Prefer to call?" />;
}
