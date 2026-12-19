import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionButton } from "@/components/forms/action-button";
import { RecordForm } from "@/components/forms/record-form";
import { Crumbs, Fold } from "@/components/inventory/crumbs";
import { PhotosCard, PublishCard, TermsCard } from "@/components/inventory/listing-controls";
import { PlaceTicketsCard } from "@/components/maintenance/ticket-parts";
import { StatusPanel } from "@/components/inventory/status-panel";
import { AssetsCard, KeysCard } from "@/components/inventory/upkeep-cards";
import { Loading, PageHeading } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { deleteInventoryAction, saveBedAction } from "@/lib/inventory/actions";
import { BED_FIELDS, fieldValues } from "@/lib/inventory/forms";
import { isUuid } from "@/lib/inventory/ids";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Bed" };

async function Bed({ params }: Pick<PageProps<"/admin/inventory/beds/[id]">, "params">) {
  const { id } = await params;
  const viewer = await requireAccess("/admin/inventory");
  if (!isUuid(id)) notFound();
  const canEdit = viewer.role === "staff" || viewer.role === "admin";
  const supabase = await createClient();
  // Row Level Security decides: a caretaker of another property gets no row, and so "not found".
  const { data: bed } = await supabase.from("beds").select("*").eq("id", id).maybeSingle();
  if (!bed) notFound();
  const [{ data: unit }, { data: media }] = await Promise.all([
    supabase.from("units").select("id, code, name, property_id, published").eq("id", bed.unit_id).maybeSingle(),
    supabase.from("unit_media").select("id, path, thumb_path, caption, is_cover").eq("bed_id", id).order("sort_order").order("created_at"),
  ]);
  const { data: property } = unit
    ? await supabase.from("properties").select("id, name").eq("id", unit.property_id).maybeSingle()
    : { data: null };

  return (
    <div className="space-y-6">
      <Crumbs
        trail={[
          { href: "/admin/inventory", label: "Inventory" },
          ...(property ? [{ href: `/admin/inventory/properties/${property.id}`, label: property.name }] : []),
          ...(unit ? [{ href: `/admin/inventory/units/${unit.id}`, label: `${unit.code} · ${unit.name}` }] : []),
        ]}
      />
      <PageHeading title={`Bed ${bed.code} · ${bed.label}`} />

      <StatusPanel kind="bed" id={bed.id} status={bed.status} availableFrom={bed.available_from} derived={false} canEdit={canEdit} />
      <TermsCard terms={bed} />

      {canEdit ? (
        <Fold title="Edit bed">
          <RecordForm form="bed" action={saveBedAction} values={fieldValues(BED_FIELDS, bed)} hidden={{ id: bed.id }} submitLabel="Save bed" idPrefix="bed" />
        </Fold>
      ) : null}

      <PhotosCard kind="bed" id={bed.id} media={media ?? []} canEdit={canEdit} note="Photos of this bed. The unit's photos are shown on its listing as well." />

      <PublishCard
        kind="bed"
        id={bed.id}
        published={bed.published}
        canEdit={canEdit}
        note={unit && !unit.published ? "Its unit is not published yet, so this bed stays hidden until the unit is published too." : "The description comes from its unit."}
      />

      <AssetsCard place={{ kind: "bed", id: bed.id }} canEdit={canEdit} />
      <KeysCard place={{ kind: "bed", id: bed.id }} isOffice={canEdit} />
      <PlaceTicketsCard place={{ kind: "bed", id: bed.id }} viewerId={viewer.id} />

      {canEdit && !bed.published && (bed.status === "draft" || bed.status === "inactive") ? (
        <div>
          <ActionButton
            action={deleteInventoryAction}
            hidden={{ kind: "bed", id: bed.id, back: `/admin/inventory/units/${bed.unit_id}` }}
            confirm={`Delete bed ${bed.code}? This cannot be undone.`}
            pendingLabel="Deleting…"
          >
            Delete this bed
          </ActionButton>
          <p className="mt-1 text-xs text-muted">Only a bed with no lease or reservation in its history can be deleted. Otherwise set it to Inactive.</p>
        </div>
      ) : null}
    </div>
  );
}

export default function BedPage({ params }: PageProps<"/admin/inventory/beds/[id]">) {
  return (
    <Suspense fallback={<Loading label="Loading the bed…" />}>
      <Bed params={params} />
    </Suspense>
  );
}
