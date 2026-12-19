import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { RecordForm } from "@/components/forms/record-form";
import { Fold } from "@/components/inventory/crumbs";
import { Card, EmptyState, Loading, Notice, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { savePropertyAction } from "@/lib/inventory/actions";
import { PROPERTY_KIND_LABELS, STATUSES, STATUS_LABELS } from "@/lib/inventory/constants";
import { PROPERTY_FIELDS, fieldValues } from "@/lib/inventory/forms";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Inventory" };

async function Properties() {
  const viewer = await requireAccess("/admin/inventory");
  const canEdit = viewer.role === "staff" || viewer.role === "admin";
  const supabase = await createClient();
  const [{ data: properties, error }, { data: units }, { data: owners }] = await Promise.all([
    supabase.from("properties").select("id, name, kind, area").order("name"),
    supabase.from("units").select("id, property_id, status"),
    canEdit ? supabase.from("owners").select("id, name").order("name") : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);
  if (error || !properties) {
    return <Notice tone="error">The properties could not be loaded. Reload the page to try again.</Notice>;
  }

  const counts = new Map<string, Map<string, number>>();
  for (const unit of units ?? []) {
    const perProperty = counts.get(unit.property_id) ?? new Map<string, number>();
    perProperty.set(unit.status, (perProperty.get(unit.status) ?? 0) + 1);
    counts.set(unit.property_id, perProperty);
  }

  return (
    <div className="space-y-4">
      {canEdit ? (
        <p>
          <Link href="/admin/inventory/owners" className="inline-flex min-h-11 items-center text-sm font-medium text-brand underline underline-offset-2">
            Owners
          </Link>
        </p>
      ) : (
        <p className="text-sm text-muted">You see the properties you are assigned to. Ask an admin if one is missing.</p>
      )}

      {properties.length === 0 ? (
        <EmptyState title={canEdit ? "No properties yet" : "No properties assigned to you yet"}>
          {canEdit ? "Add the first property below, then its units and beds." : "An admin assigns caretakers to properties in Settings."}
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {properties.map((property) => {
            const perStatus = counts.get(property.id);
            const total = [...(perStatus?.values() ?? [])].reduce((sum, count) => sum + count, 0);
            return (
              <li key={property.id}>
                <Card>
                  <Link href={`/admin/inventory/properties/${property.id}`} className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-2">
                    {property.name}
                  </Link>
                  <p className="text-sm text-muted">
                    {PROPERTY_KIND_LABELS[property.kind]}
                    {property.area ? ` · ${property.area}` : ""}
                  </p>
                  <p className="mt-2 text-sm">
                    {total === 0
                      ? "No units yet."
                      : `${total} ${total === 1 ? "unit" : "units"}: ${STATUSES.filter((status) => perStatus?.get(status))
                          .map((status) => `${perStatus?.get(status)} ${STATUS_LABELS[status].toLowerCase()}`)
                          .join(", ")}.`}
                  </p>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      {canEdit ? (
        <Fold title="Add a property" open={properties.length === 0}>
          <RecordForm
            form="property"
            action={savePropertyAction}
            values={fieldValues(PROPERTY_FIELDS, { kind: "residential" })}
            extraOptions={{ owner_id: (owners ?? []).map((owner) => ({ value: owner.id, label: owner.name })) }}
            submitLabel="Add property"
            idPrefix="new-property"
          />
        </Fold>
      ) : null}
    </div>
  );
}

export default function InventoryPage() {
  return (
    <>
      <PageHeading title="Inventory" lead="Properties, their units and beds, photos and status." />
      <Suspense fallback={<Loading label="Loading properties…" />}>
        <Properties />
      </Suspense>
    </>
  );
}
