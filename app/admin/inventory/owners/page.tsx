import type { Metadata } from "next";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { RecordForm } from "@/components/forms/record-form";
import { Crumbs, Fold } from "@/components/inventory/crumbs";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { deleteOwnerAction, saveOwnerAction } from "@/lib/inventory/actions";
import { OWNER_FIELDS, fieldValues } from "@/lib/inventory/forms";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Owners" };

async function Owners() {
  const viewer = await requireAccess("/admin/inventory/owners");
  const supabase = await createClient();
  const [{ data: owners, error }, { data: properties }] = await Promise.all([
    supabase.from("owners").select("id, name, contact, notes").order("name"),
    supabase.from("properties").select("id, name, owner_id"),
  ]);
  if (error || !owners) {
    return <Notice tone="error">The owners could not be loaded. Reload the page to try again.</Notice>;
  }
  return (
    <div className="space-y-4">
      {owners.length === 0 ? (
        <EmptyState title="No owners yet">Add an owner below, then choose them on a property.</EmptyState>
      ) : (
        <ul className="space-y-3">
          {owners.map((owner) => {
            const owned = (properties ?? []).filter((property) => property.owner_id === owner.id);
            return (
              <li key={owner.id}>
                <Card className="space-y-3">
                  <div>
                    <h2 className="font-medium">{owner.name}</h2>
                    <p className="text-sm text-muted">
                      {owned.length === 0 ? "Owns no property here yet." : `Owns: ${owned.map((property) => property.name).join(", ")}.`}
                    </p>
                  </div>
                  <Fold title="Edit">
                    <RecordForm
                      form="owner"
                      action={saveOwnerAction}
                      values={fieldValues(OWNER_FIELDS, owner)}
                      hidden={{ id: owner.id }}
                      submitLabel="Save owner"
                      idPrefix={`owner-${owner.id}`}
                    />
                  </Fold>
                  {viewer.role === "admin" && owned.length === 0 ? (
                    <ActionButton action={deleteOwnerAction} hidden={{ id: owner.id }} confirm={`Delete ${owner.name}? This cannot be undone.`} pendingLabel="Deleting…">
                      Delete owner
                    </ActionButton>
                  ) : null}
                </Card>
              </li>
            );
          })}
        </ul>
      )}
      <Fold title="Add an owner" open={owners.length === 0}>
        <RecordForm form="owner" action={saveOwnerAction} values={fieldValues(OWNER_FIELDS, null)} submitLabel="Add owner" idPrefix="new-owner" />
      </Fold>
    </div>
  );
}

export default function OwnersPage() {
  return (
    <>
      <Crumbs trail={[{ href: "/admin/inventory", label: "Inventory" }]} />
      <PageHeading title="Owners" lead="Who owns each property. Used in reports only, and never shown on the public site." />
      <Suspense fallback={<Loading label="Loading owners…" />}>
        <Owners />
      </Suspense>
    </>
  );
}
