import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { RecordForm } from "@/components/forms/record-form";
import { Crumbs, Facts, Fold } from "@/components/inventory/crumbs";
import { PhotosCard, PublishCard, TermsCard } from "@/components/inventory/listing-controls";
import { PlaceTicketsCard } from "@/components/maintenance/ticket-parts";
import { PublishedBadge, StatusBadge } from "@/components/inventory/status-badge";
import { StatusPanel } from "@/components/inventory/status-panel";
import { AssetsCard, KeysCard, MetersCard } from "@/components/inventory/upkeep-cards";
import { Card, EmptyState, Loading, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { deleteInventoryAction, saveBedAction, saveUnitAction } from "@/lib/inventory/actions";
import { RENT_MODE_LABELS, UNIT_TYPE_LABELS } from "@/lib/inventory/constants";
import { BED_FIELDS, UNIT_FIELDS, fieldValues } from "@/lib/inventory/forms";
import { isUuid } from "@/lib/inventory/ids";
import { formatPesos } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Unit" };

async function Unit({ params }: Pick<PageProps<"/admin/inventory/units/[id]">, "params">) {
  const { id } = await params;
  const viewer = await requireAccess("/admin/inventory");
  if (!isUuid(id)) notFound();
  const canEdit = viewer.role === "staff" || viewer.role === "admin";
  const supabase = await createClient();
  // Row Level Security decides: a caretaker of another property gets no row, and so "not found".
  const { data: unit } = await supabase.from("units").select("*").eq("id", id).maybeSingle();
  if (!unit) notFound();
  const byBed = unit.rent_mode === "by_bed";
  const [{ data: property }, { data: media }, { data: beds }] = await Promise.all([
    supabase.from("properties").select("id, name").eq("id", unit.property_id).maybeSingle(),
    supabase.from("unit_media").select("id, path, thumb_path, caption, is_cover").eq("unit_id", id).order("sort_order").order("created_at"),
    byBed
      ? supabase.from("beds").select("id, code, label, status, available_from, published, monthly_rent_centavos").eq("unit_id", id).order("code")
      : Promise.resolve({ data: [] as never[] }),
  ]);

  return (
    <div className="space-y-6">
      <Crumbs
        trail={[
          { href: "/admin/inventory", label: "Inventory" },
          ...(property ? [{ href: `/admin/inventory/properties/${property.id}`, label: property.name }] : []),
        ]}
      />
      <PageHeading title={`${unit.code} · ${unit.name}`} lead={`${UNIT_TYPE_LABELS[unit.type]} · ${RENT_MODE_LABELS[unit.rent_mode]}`} />

      <StatusPanel kind="unit" id={unit.id} status={unit.status} availableFrom={unit.available_from} derived={byBed} canEdit={canEdit} />

      <Card>
        <Facts
          rows={[
            ["Floor area", unit.floor_area_sqm === null ? "" : `${unit.floor_area_sqm} m²`],
            ["Capacity", unit.capacity === null ? "" : `${unit.capacity} ${unit.capacity === 1 ? "person" : "people"}`],
            ["Description", unit.description],
            ["What is included", unit.inclusions],
          ]}
        />
      </Card>

      {byBed ? null : <TermsCard terms={unit} />}

      {canEdit ? (
        <Fold title="Edit unit">
          <RecordForm form="unit" action={saveUnitAction} values={fieldValues(UNIT_FIELDS, unit)} hidden={{ id: unit.id }} submitLabel="Save unit" idPrefix="unit" />
        </Fold>
      ) : null}

      <PhotosCard kind="unit" id={unit.id} media={media ?? []} canEdit={canEdit} note={byBed ? "These photos are also shown on each bed's listing." : undefined} />

      <PublishCard
        kind="unit"
        id={unit.id}
        published={unit.published}
        canEdit={canEdit}
        note={byBed ? "This unit is rented by the bed: visitors see its published beds, and only while the unit itself is published. It needs no rent of its own." : undefined}
      />

      {byBed ? (
        <section className="space-y-3">
          <h2 className="text-lg font-medium">Beds</h2>
          {!beds || beds.length === 0 ? (
            <EmptyState title="No beds yet">{canEdit ? "Add the first bed below." : "Office staff add beds."}</EmptyState>
          ) : (
            <ul className="space-y-3">
              {beds.map((bed) => (
                <li key={bed.id}>
                  <Card>
                    <Link href={`/admin/inventory/beds/${bed.id}`} className="inline-flex min-h-11 items-center font-medium text-brand underline underline-offset-2">
                      {bed.code} · {bed.label}
                    </Link>
                    <p className="text-sm text-muted">{bed.monthly_rent_centavos === null ? "No rent set" : `${formatPesos(bed.monthly_rent_centavos)} a month`}</p>
                    <p className="mt-2 flex flex-wrap gap-2">
                      <StatusBadge status={bed.status} availableFrom={bed.available_from} />
                      <PublishedBadge published={bed.published} />
                    </p>
                  </Card>
                </li>
              ))}
            </ul>
          )}
          {canEdit ? (
            <Fold title="Add a bed" open={!beds || beds.length === 0}>
              <RecordForm form="bed" action={saveBedAction} values={fieldValues(BED_FIELDS, null)} hidden={{ unit_id: unit.id }} submitLabel="Add bed" idPrefix="new-bed" />
            </Fold>
          ) : null}
        </section>
      ) : null}

      <AssetsCard place={{ kind: "unit", id: unit.id }} canEdit={canEdit} />
      <KeysCard place={{ kind: "unit", id: unit.id }} isOffice={canEdit} />
      <PlaceTicketsCard place={{ kind: "unit", id: unit.id }} viewerId={viewer.id} />
      <MetersCard unitId={unit.id} viewerId={viewer.id} isOffice={canEdit} byBed={byBed} />

      {canEdit && !unit.published && (unit.status === "draft" || unit.status === "inactive") ? (
        <div>
          <ActionButton
            action={deleteInventoryAction}
            hidden={{ kind: "unit", id: unit.id, back: `/admin/inventory/properties/${unit.property_id}` }}
            confirm={`Delete ${unit.code}${byBed ? " and its beds" : ""}? This cannot be undone.`}
            pendingLabel="Deleting…"
          >
            Delete this unit
          </ActionButton>
          <p className="mt-1 text-xs text-muted">Only a unit with no lease or reservation in its history can be deleted. Otherwise set it to Inactive.</p>
        </div>
      ) : null}
    </div>
  );
}

export default function UnitPage({ params }: PageProps<"/admin/inventory/units/[id]">) {
  return (
    <Suspense fallback={<Loading label="Loading the unit…" />}>
      <Unit params={params} />
    </Suspense>
  );
}
