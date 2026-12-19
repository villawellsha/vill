import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { FieldsForm, type FormField } from "@/components/forms/fields-form";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { savePolicyAction } from "@/lib/bookings/online-actions";
import { policyLines, tiersToText } from "@/lib/bookings/policy";
import { onlinePayment } from "@/lib/payments/availability";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Cancellation policies" };

const FIELDS: FormField[] = [
  { name: "name", label: "Name", kind: "text", maxLength: 100, wide: true },
  {
    name: "tiers",
    label: "Share of the holding fee returned",
    kind: "textarea",
    wide: true,
    hint: "One line for each case: the days left before move-in, a space, then the percent returned. For example, a line reading 7 50 means that with 7 or more days left, 50% is returned. The line that applies is the one with the most days not above the days left. Include a line for 0 days.",
  },
  {
    name: "active",
    label: "In force",
    kind: "select",
    wide: true,
    options: [
      { value: "", label: "No: keep it as a draft" },
      { value: "on", label: "Yes: new bookings take this policy, and any other policy is switched off" },
    ],
  },
];

async function Policies() {
  await requireAccess("/admin/settings/policies");
  const supabase = await createClient();
  const { data: policies, error } = await supabase.from("cancellation_policies").select("id, name, tiers, active, updated_at").order("active", { ascending: false }).order("name");
  if (error || !policies) return <Notice tone="error">The policies could not be loaded. Reload the page to try again.</Notice>;
  const online = onlinePayment();
  const inForce = policies.some((policy) => policy.active);

  return (
    <div className="space-y-6">
      {!inForce ? (
        <Notice tone="warn">No policy is in force, so no place can be booked online: visitors apply instead. Add a policy below and put it in force to allow online booking.</Notice>
      ) : null}
      {!online.on ? <Notice>Online payment is switched off on this site ({online.reason}), so online booking is off whatever is set here.</Notice> : null}

      {policies.length === 0 ? (
        <EmptyState title="No cancellation policy yet">The owner decides how much of a holding fee is returned, by days before move-in. Nothing is assumed.</EmptyState>
      ) : (
        <ul className="space-y-4">
          {policies.map((policy) => (
            <li key={policy.id}>
              <Card className="space-y-3">
                <h2 className="text-lg font-medium">
                  {policy.name} <span className={`text-sm font-normal ${policy.active ? "text-ok" : "text-muted"}`}>· {policy.active ? "In force" : "Not in force"}</span>
                </h2>
                <ul className="list-disc space-y-1 pl-5 text-sm">
                  {policyLines(policy.tiers).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
                <details>
                  <summary className="flex min-h-11 cursor-pointer items-center text-sm text-brand underline underline-offset-2">Change this policy</summary>
                  <div className="pt-2">
                    <FieldsForm
                      action={savePolicyAction}
                      fields={FIELDS}
                      values={{ name: policy.name, tiers: tiersToText(policy.tiers), active: policy.active ? "on" : "" }}
                      hidden={{ id: policy.id }}
                      submitLabel="Save policy"
                      idPrefix={`policy-${policy.id}`}
                      kind="secondary"
                    />
                  </div>
                </details>
              </Card>
            </li>
          ))}
        </ul>
      )}

      <Card className="space-y-3">
        <h2 className="text-lg font-medium">Add a policy</h2>
        <FieldsForm action={savePolicyAction} fields={FIELDS} values={{ active: "" }} submitLabel="Add policy" idPrefix="policy-new" />
      </Card>
      <p className="text-sm text-muted">
        A booking keeps the policy that was in force when it was made; changes here reach only bookings made afterwards. When our staff decline a booking, all of the fee is returned whatever the policy says.
      </p>
      <p className="text-sm">
        <Link href="/admin/settings" className="text-brand underline underline-offset-2">
          Back to settings
        </Link>
      </p>
    </div>
  );
}

export default function PoliciesPage() {
  return (
    <>
      <PageHeading title="Cancellation policies" lead="How much of a holding fee is returned when a booking is cancelled or its hold runs out, by days before move-in." />
      <Suspense fallback={<Loading label="Loading policies…" />}>
        <Policies />
      </Suspense>
    </>
  );
}
