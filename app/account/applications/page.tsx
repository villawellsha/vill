import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { Facts } from "@/components/inventory/crumbs";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { withdrawApplicationAction } from "@/lib/bookings/actions";
import { APPLICATION_STATUS_FOR_APPLICANT, APPLICATION_STATUS_LABELS, isOpenApplication } from "@/lib/bookings/constants";
import { placeTitles } from "@/lib/bookings/queries";
import { formatManilaDateTime, formatManilaDay } from "@/lib/dates";
import { createClient } from "@/lib/supabase/server";
import { AttachIdForm } from "./attach-id-form";

export const metadata: Metadata = { title: "My applications" };

async function Applications() {
  const viewer = await requireAccess("/account/applications");
  const supabase = await createClient();
  const { data: applications, error } = await supabase
    .from("applications")
    .select("id, unit_id, bed_id, desired_move_in, stay_months, occupants, id_file_path, status, decision_note, created_at")
    .eq("applicant_id", viewer.id)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error || !applications) return <Notice tone="error">Your applications could not be loaded. Reload the page to try again.</Notice>;
  if (applications.length === 0) {
    return (
      <EmptyState title="No applications yet">
        Find a place you like and press Apply on its page.{" "}
        <Link href="/search" className="text-brand underline underline-offset-2">
          See the places you can rent now
        </Link>
      </EmptyState>
    );
  }
  const title = await placeTitles(supabase, applications);
  return (
    <ul className="space-y-4">
      {applications.map((application) => {
        const open = isOpenApplication(application.status);
        return (
          <li key={application.id}>
            <Card className="space-y-3">
              <h2 className="text-lg font-medium">{title(application)}</h2>
              <p>
                <span className="font-medium">{APPLICATION_STATUS_LABELS[application.status]}.</span> {APPLICATION_STATUS_FOR_APPLICANT[application.status]}
              </p>
              <Facts
                rows={[
                  ["Sent", formatManilaDateTime(application.created_at)],
                  ["Move-in date", formatManilaDay(application.desired_move_in)],
                  ["Months", application.stay_months === null ? "Not given" : String(application.stay_months)],
                  ["People", String(application.occupants)],
                  ["ID", application.id_file_path ? "Attached" : "Not attached yet"],
                  ...(application.decision_note !== "" ? ([[application.status === "declined" ? "Reason" : "Note from our staff", application.decision_note]] as [string, string][]) : []),
                ]}
              />
              {open ? (
                <>
                  <AttachIdForm applicationId={application.id} ownerId={viewer.id} hasId={application.id_file_path !== null} />
                  <ActionButton action={withdrawApplicationAction} hidden={{ id: application.id }} confirm="Withdraw this application? A hold made for it is released.">
                    Withdraw application
                  </ActionButton>
                </>
              ) : null}
            </Card>
          </li>
        );
      })}
    </ul>
  );
}

export default function MyApplicationsPage() {
  return (
    <>
      <PageHeading title="My applications" lead="Each application you sent, and where it stands." />
      <Suspense fallback={<Loading />}>
        <Applications />
      </Suspense>
    </>
  );
}
