import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ChecklistLines, DepositSummaryCard, PhotoLinks, photoLinks } from "@/components/checklists/checklist-parts";
import { ActionButton } from "@/components/forms/action-button";
import { FieldsForm, type FormField } from "@/components/forms/fields-form";
import { PrivateFileField } from "@/components/forms/private-file-field";
import { Crumbs, Facts, Fold } from "@/components/inventory/crumbs";
import { Card, Loading, Notice, PageHeading } from "@/components/ui";
import { ASSET_CONDITIONS, ASSET_CONDITION_LABELS } from "@/lib/assets/constants";
import { requireAccess } from "@/lib/auth/session";
import { addChecklistItemAction, completeChecklistAction, openChecklistAction, removeChecklistItemAction, saveChecklistItemAction } from "@/lib/checklists/actions";
import { INSPECTION_KIND_LABELS, INSPECTION_STATUS_LABELS, gotWorse } from "@/lib/checklists/constants";
import { formatManilaDateTime } from "@/lib/dates";
import { isUuid } from "@/lib/inventory/ids";
import { listPlaces, placeLabel } from "@/lib/leads/queries";
import { centavosToInput } from "@/lib/money";
import { createClient } from "@/lib/supabase/server";

export const metadata: Metadata = { title: "Checklist" };

async function Checklist({ params, searchParams }: Pick<PageProps<"/admin/checklists/[id]">, "params" | "searchParams">) {
  const { id } = await params;
  const viewer = await requireAccess("/admin/checklists");
  if (!isUuid(id)) notFound();
  const isOffice = viewer.role === "staff" || viewer.role === "admin";
  const supabase = await createClient();
  // Row Level Security decides: a caretaker of another property gets no row, and so "not found".
  const { data: inspection } = await supabase.from("inspections").select("*").eq("id", id).maybeSingle();
  if (!inspection) notFound();
  const [{ data: rows }, places] = await Promise.all([
    supabase.from("inspection_items").select("*").eq("inspection_id", id).order("sort_order").order("created_at"),
    listPlaces(supabase),
  ]);
  const items = rows ?? [];
  const links = await photoLinks(supabase, items);
  const moveOut = inspection.kind === "move_out";
  const draft = inspection.status === "draft";
  const ready = items.filter((item) => item.condition !== null && item.photos.length > 0).length;
  const fromCheckIn = (await searchParams).from === "check-in";

  return (
    <div className="space-y-6">
      <Crumbs trail={[{ href: "/admin/checklists", label: "Checklists" }]} />
      <PageHeading title={`${INSPECTION_KIND_LABELS[inspection.kind]} · ${placeLabel(places, inspection)}`} lead={INSPECTION_STATUS_LABELS[inspection.status]} />
      {fromCheckIn ? <Notice tone="ok">The tenant is checked in. Fill in the move-in checklist with them now.</Notice> : null}

      <Card className="space-y-3">
        <Facts
          rows={[
            ["Lines ready", `${ready} of ${items.length}`],
            ...(inspection.completed_at ? ([["Completed", formatManilaDateTime(inspection.completed_at)]] as [string, string][]) : []),
            ...(inspection.status === "completed"
              ? ([["Tenant", inspection.tenant_acknowledged_at ? `Acknowledged ${formatManilaDateTime(inspection.tenant_acknowledged_at)}` : "Not yet acknowledged"]] as [string, string][])
              : []),
          ]}
        />
        {moveOut ? null : (
          <ActionButton action={openChecklistAction} hidden={{ lease_id: inspection.lease_id, kind: "move_out" }}>
            Open or start the move-out checklist
          </ActionButton>
        )}
        {isOffice ? (
          <Link href={`/admin/leases/${inspection.lease_id}`} className="inline-flex min-h-11 items-center text-sm text-brand underline underline-offset-2">
            Open the lease
          </Link>
        ) : null}
      </Card>

      {inspection.status === "completed" && inspection.summary && moveOut ? isOffice ? <DepositSummaryCard summary={inspection.summary} /> : null : null}

      {draft ? (
        <>
          <ul className="space-y-4">
            {items.map((item) => {
              const worse = gotWorse(item.move_in_condition, item.condition);
              const fields: FormField[] = [
                {
                  name: "condition",
                  label: moveOut ? "Condition at move-out" : "Condition",
                  kind: "select",
                  emptyLabel: "Choose",
                  options: ASSET_CONDITIONS.map((condition) => ({ value: condition, label: ASSET_CONDITION_LABELS[condition] })),
                },
                ...(moveOut && isOffice
                  ? ([{ name: "damage", label: "Damage amount (₱)", kind: "money", optional: true, hint: worse ? "Taken from the deposit when the checklist is completed." : "Only for an item that is worse than at move-in. Save the condition first." }] as FormField[])
                  : []),
                { name: "note", label: "Note", kind: "textarea", maxLength: 1000, wide: true, optional: true },
              ];
              return (
                <li key={item.id}>
                  <Card className="space-y-3">
                    <h2 className="font-medium">{item.label}</h2>
                    {moveOut ? <p className="text-sm">At move-in: {item.move_in_condition ? ASSET_CONDITION_LABELS[item.move_in_condition] : "not recorded"}</p> : null}
                    <p className={`text-sm ${item.condition && item.photos.length > 0 ? "text-ok" : "text-muted"}`}>
                      {item.condition && item.photos.length > 0 ? "Ready" : `Still needs ${[item.condition ? "" : "a condition", item.photos.length > 0 ? "" : "a photo"].filter(Boolean).join(" and ")}`}
                    </p>
                    <FieldsForm
                      action={saveChecklistItemAction}
                      fields={fields}
                      values={{ condition: item.condition ?? "", note: item.note, damage: item.damage_centavos > 0 ? centavosToInput(item.damage_centavos) : "" }}
                      hidden={{ item_id: item.id }}
                      submitLabel="Save this line"
                      idPrefix={`item-${item.id}`}
                      kind="secondary"
                    >
                      {item.photos.map((path) => (
                        <input key={path} type="hidden" name="photo" value={path} />
                      ))}
                      <PhotoLinks photos={item.photos} links={links} />
                      {item.photos.length > 0 ? (
                        <fieldset className="space-y-1 text-sm">
                          <legend className="font-medium">Take a photo off this line</legend>
                          {item.photos.map((path, index) => (
                            <label key={path} className="flex min-h-11 items-center gap-3">
                              <input type="checkbox" name="drop" value={path} className="size-5 shrink-0" />
                              <span>Photo {index + 1}</span>
                            </label>
                          ))}
                        </fieldset>
                      ) : null}
                      <PrivateFileField
                        name="new_photo"
                        ownerId={viewer.id}
                        folder="checklists"
                        label="Add a photo"
                        hint="A JPG, PNG or WebP picture under 8 MB. Save the line, then add the next one. Up to 10 photos."
                        id={`photo-${item.id}`}
                      />
                    </FieldsForm>
                    {item.asset_id === null && item.move_in_item_id === null ? (
                      <ActionButton action={removeChecklistItemAction} hidden={{ item_id: item.id }} confirm={`Remove the line "${item.label}"?`}>
                        Remove this line
                      </ActionButton>
                    ) : null}
                  </Card>
                </li>
              );
            })}
          </ul>

          <Fold title="Add a line">
            <FieldsForm
              action={addChecklistItemAction}
              fields={[{ name: "label", label: "Area or item", kind: "text", maxLength: 200, wide: true, hint: "For example: Bathroom, Windows, Door lock." }]}
              hidden={{ inspection_id: inspection.id }}
              submitLabel="Add line"
              idPrefix="add-line"
              kind="secondary"
            />
          </Fold>

          <Card className="space-y-3">
            <h2 className="text-lg font-medium">Complete the checklist</h2>
            {moveOut ? (
              <p className="text-sm">
                Completing it settles the deposit: each damage amount is taken from the deposit, then the unpaid charges; damage beyond the deposit becomes one charge. After that the checklist cannot be edited, and the lease can be ended.
              </p>
            ) : (
              <p className="text-sm">After it is completed it cannot be edited. The tenant then acknowledges it under My account.</p>
            )}
            {moveOut && !isOffice ? (
              <Notice>Office staff complete a move-out checklist, because it settles the deposit. Fill in every line, then tell the office it is ready.</Notice>
            ) : ready < items.length || items.length === 0 ? (
              <Notice>{items.length === 0 ? "Add at least one line first." : `${items.length - ready} of the lines still need a condition and at least one photo.`}</Notice>
            ) : (
              <ActionButton action={completeChecklistAction} hidden={{ inspection_id: inspection.id }} kind="primary" confirm="Complete this checklist? It cannot be edited afterwards." pendingLabel="Completing…">
                Complete the checklist
              </ActionButton>
            )}
          </Card>
        </>
      ) : (
        <ChecklistLines items={items} links={links} moveOut={moveOut} />
      )}
    </div>
  );
}

export default function ChecklistPage({ params, searchParams }: PageProps<"/admin/checklists/[id]">) {
  return (
    <Suspense fallback={<Loading label="Loading the checklist…" />}>
      <Checklist params={params} searchParams={searchParams} />
    </Suspense>
  );
}
