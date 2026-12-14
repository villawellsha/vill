import type { Metadata } from "next";
import { FormPage } from "@/components/site/form-page";

export const metadata: Metadata = {
  title: "Contact",
  description: "Call, message or email Villa Wellsha in Novaliches, Quezon City. Phones, Facebook and a contact form answered by the host.",
};

export default function ContactPage() {
  return <FormPage type="message" eyebrow="Contact" title="Talk to the host" lead="Ask anything about dates, rates or the place. A real person answers." asideTitle="Prefer to call?" />;
}
