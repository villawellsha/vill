import type { Metadata } from "next";
import { Card, Notice, PageHeading } from "@/components/ui";

export const metadata: Metadata = { title: "Privacy notice" };

export default function PrivacyPage() {
  return (
    <>
      <PageHeading title="Privacy notice" />
      <Card className="space-y-3">
        <Notice tone="warn">
          The operator has not yet supplied the full text of this notice (SPEC §11, item 14). The summary below
          describes what the system does today.
        </Notice>
        <p>
          When you create an account we keep your name, email address and, if you give it, your mobile number. They
          are used to handle your application, booking and rental, and to send you messages about them.
        </p>
        <p>
          Your details are visible to you and to the office staff. This site uses no analytics or advertising
          scripts.
        </p>
        <p>You may ask the office to correct or delete your details, as the Data Privacy Act of 2012 provides.</p>
      </Card>
    </>
  );
}
