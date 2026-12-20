import type { Metadata } from "next";
import { Suspense } from "react";
import { Card, Loading, Notice, PageHeading } from "@/components/ui";
import { supabaseConfigured } from "@/lib/env";
import { ALWAYS_TRUE, noticeParagraphs, WHAT_IS_KEPT } from "@/lib/privacy";
import { createPublicClient } from "@/lib/supabase/public";

export const metadata: Metadata = { title: "Privacy notice" };

type Business = { notice: string[]; name: string; address: string; contact: string; email: string };

async function loadBusiness(): Promise<Business | null> {
  if (!supabaseConfigured()) return null;
  const supabase = await createPublicClient();
  const { data, error } = await supabase
    .from("settings")
    .select("key, value")
    .in("key", ["business_privacy_notice", "business_name", "business_address", "business_contact", "business_email"]);
  if (error || !data) return null;
  const text = (key: string) => {
    const value = data.find((row) => row.key === key)?.value;
    return typeof value === "string" ? value.trim() : "";
  };
  return {
    notice: noticeParagraphs(text("business_privacy_notice")),
    name: text("business_name"),
    address: text("business_address"),
    contact: text("business_contact"),
    email: text("business_email"),
  };
}

/** The operator's own notice and contact details: entered by the admin under Settings, so read on each visit. */
async function OperatorNotice() {
  const business = await loadBusiness();
  const contact = business ? [business.name, business.address, business.contact, business.email].filter((line) => line !== "") : [];
  return (
    <>
      {business && business.notice.length > 0 ? (
        <Card className="space-y-3">
          <h2 className="font-medium">Our notice</h2>
          {business.notice.map((paragraph, index) => (
            <p key={index} className="whitespace-pre-line break-words">
              {paragraph}
            </p>
          ))}
        </Card>
      ) : (
        <Notice tone="warn">
          The operator of this site has not yet published the full text of its privacy notice. What follows describes what the system keeps and who can see it.
        </Notice>
      )}
      <Card className="space-y-2">
        <h2 className="font-medium">Who to ask</h2>
        <p>You may ask to see, correct or delete your details, or withdraw your consent, as the Data Privacy Act of 2012 (Republic Act No. 10173) provides.</p>
        {contact.length > 0 ? (
          <address className="not-italic text-sm">
            {contact.map((line) => (
              <span key={line} className="block break-words">
                {line}
              </span>
            ))}
          </address>
        ) : (
          <p className="text-sm text-muted">Ask at the office. The operator has not yet published contact details here.</p>
        )}
      </Card>
    </>
  );
}

export default function PrivacyPage() {
  return (
    <>
      <PageHeading title="Privacy notice" lead="What this site keeps about you, why, and who can see it." />
      <div className="space-y-4">
        <Suspense fallback={<Loading label="Loading the notice…" />}>
          <OperatorNotice />
        </Suspense>
        <Card className="space-y-3">
          <h2 className="font-medium">What is kept, and who sees it</h2>
          <dl className="space-y-3">
            {WHAT_IS_KEPT.map((item) => (
              <div key={item.when}>
                <dt className="font-medium">{item.when}</dt>
                <dd className="text-sm">
                  {item.what} <span className="text-muted">Seen by: {item.who}</span>
                </dd>
              </div>
            ))}
          </dl>
          <ul className="list-disc space-y-1 pl-5 text-sm">
            {ALWAYS_TRUE.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </Card>
      </div>
    </>
  );
}
