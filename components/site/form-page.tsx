import { ContactDetails } from "@/components/site/contact-details";
import { InquiryForm } from "@/components/site/inquiry-form";
import { PageHeader } from "@/components/site/section";
import { issueFormToken } from "@/lib/form-token";
import { getSettings } from "@/lib/site";
import { todayManila } from "@/lib/time";
import type { InquiryType } from "@/lib/types";

export async function FormPage({ type, eyebrow, title, lead, asideTitle }: { type: InquiryType; eyebrow: string; title: string; lead: string; asideTitle: string }) {
  const settings = await getSettings();
  return (
    <>
      <PageHeader eyebrow={eyebrow} title={title} lead={lead} />
      <div className="container-page grid gap-10 py-12 md:grid-cols-[3fr_2fr] md:gap-16 md:py-16">
        <div className="rounded-lg border bg-card p-6 md:p-8">
          <InquiryForm type={type} token={issueFormToken()} minDate={todayManila()} />
        </div>
        <aside>
          <h2 className="text-2xl font-medium">{asideTitle}</h2>
          <div className="mt-4">
            <ContactDetails settings={settings} />
          </div>
        </aside>
      </div>
    </>
  );
}
