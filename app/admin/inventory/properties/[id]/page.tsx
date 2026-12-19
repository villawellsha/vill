import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { RecordForm } from "@/components/forms/record-form";
import { Crumbs, Facts, Fold } from "@/components/inventory/crumbs";
import { PublishedBadge, StatusBadge } from "@/components/inventory/status-badge";
import { Card, EmptyState, Loading, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { deletePropertyAction, savePropertyAction, saveUnitAction } from "@/lib/inventory/actions";
import { PROPERTY_KIND_LABELS, RENT_MODE_LABELS, UNIT_TYPE_LABELS } from "@/lib/inventory/constants";
import { PROPERTY_FIELDS, UNIT_FIELDS, fieldValues } from "@/lib/inventory/forms";
import { isUuid } from "@/lib/inventory/ids";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Property" };

async function Property({ params }: Pick<PageProps<"/admin/inventory/properties/[id]">, "params">) {
  const { id } = await params;
  const viewer = await requireAccess("/admin/inventory");
  if (!isUuid(id)) notFound();
  const canEdit = viewer.role === "staff" || viewer.role === "admin";
  const supabase = await createClient();
  // Row Level Security decides: a caretaker of another property gets no row, and so "not found".
  const { data: property } = await supabase.from("properties").select("*").eq("id", id).maybeSingle();
  if (!property) notFound();
  const [{ data: units }, { data: owners }] = await Promise.all([
    supabase
      .from("units")
      .select("id, code, name, type, rent_mode, status, available_from, published, monthly_rent_centavos")
      .eq("property_id", id)
      .order("code"),
    canEdit ? supabase.from("owners").select("id, name").order("name") : Promise.resolve({ data: [] as { id: string; name: string }[] }),
  ]);
  const ownerName = (owners ?? []).find((owner) => owner.id === property.owner_id)?.name;

  return (
    <div className="space-y-6">
      <PageHeading title={property.name} lead={`${PROPERTY_KIND_LABELS[property.kind]}${property.area ? ` · ${property.area}` : ""}`} />

      <Card>
        <Facts
          rows={[
            ["Address", property.address],
            ["Area", property.area],
            ["Map point", property.latitude !== null && property.longitude !== null ? `${property.latitude}, ${property.longitude}` : "Not set. Listings show without a map."],
            ["House rules", property.house_rules],
            ...(canEdit ? ([["Owner", ownerName ?? "Not set"]] as [string, string][]) : []),
            ["Internal notes", property.internal_notes],
          ]}
        />
      </Card>

      {canEdit ? (
        <Fold title="Edit property">
          <RecordForm
            form="property"
            action={savePropertyAction}
            values={fieldValues(PROPERTY_FIELDS, property)}
            hidden={{ id: property.id }}
            extraOptions={{ owner_id: (owners ?? []).map((owner) => ({ value: owner.id, label: owner.name })) }}
            submitLabel="Save property"
            idPrefix="property"
          />
        </Fold>
      ) : null}

      <section className="space-y-3">
        <h2 className="text-lg font-medium">Units</h2>
        {!units || units.length === 0 ? (
          <EmptyState title="No units yet">{canEdit ? "Add the first unit below." : "Office staff add units."}</EmptyState>
        ) : (
          <ul className="space-y-3">
            {units.map((unit) => (
              <li key={unit.id}>
                <Card>
                  <Link href={`/admin/inventory/units/${unit.id}`} className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-2">
                    {unit.code} · {unit.name}
                  </Link>
                  <p className="text-sm text-muted">
                    {UNIT_TYPE_LABELS[unit.type]} · {RENT_MODE_LABELS[unit.rent_mode]}
                    {unit.rent_mode === "whole" && unit.monthly_rent_centavos !== null ? ` · ${formatPesos(unit.monthly_rent_centavos)} a month` : ""}
                  </p>
                  <p className="mt-2 flex flex-wrap gap-2">
                    <StatusBadge status={unit.status} availableFrom={unit.available_from} />
                    <PublishedBadge published={unit.published} />
                  </p>
                </Card>
              </li>
            ))}
          </ul>
        )}
        {canEdit ? (
          <Fold title="Add a unit" open={!units || units.length === 0}>
            <RecordForm
              form="unit"
              action={saveUnitAction}
              values={fieldValues(UNIT_FIELDS, { type: "apartment", rent_mode: "whole" })}
              hidden={{ property_id: property.id }}
              submitLabel="Add unit"
              idPrefix="new-unit"
            />
          </Fold>
        ) : null}
      </section>

      {viewer.role === "admin" && (!units || units.length === 0) ? (
        <ActionButton action={deletePropertyAction} hidden={{ id: property.id }} confirm={`Delete ${property.name}? This cannot be undone.`} pendingLabel="Deleting…">
          Delete this property
        </ActionButton>
      ) : null}
    </div>
  );
}

export default function PropertyPage({ params }: PageProps<"/admin/inventory/properties/[id]">) {
  return (
    <>
      <Crumbs trail={[{ href: "/admin/inventory", label: "Inventory" }]} />
      <Suspense fallback={<Loading label="Loading the property…" />}>
        <Property params={params} />
      </Suspense>
    </>
  );
}
