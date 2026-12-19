import { ActionButton } from "@/components/forms/action-button";
import { FieldsForm } from "@/components/forms/fields-form";
import { PrivateFileField } from "@/components/forms/private-file-field";
import { Fold } from "@/components/inventory/crumbs";
import { Card } from "@/components/ui";
import {
  chargeMeterReadingAction,
  deleteAssetAction,
  deleteMeterReadingAction,
  recordKeyAction,
  recordMeterReadingAction,
  saveAssetAction,
  setAssetActiveAction,
} from "@/lib/assets/actions";
import { ASSET_CONDITION_LABELS, CONDITION_SOURCE_LABELS, KEY_ACTIONS, KEY_ACTION_LABELS, METER_TYPES, METER_TYPE_LABELS, METER_UNITS, keyStates } from "@/lib/assets/constants";
import { formatManilaDateTime, formatManilaDay } from "@/lib/dates";
import { centavosToInput, formatPesos } from "@/lib/money";
import { signedUrl } from "@/lib/storage";
import { createClient } from "@/lib/supabase/server";

type Place = { kind: "unit" | "bed"; id: string };

const ASSET_FIELDS = [
  { name: "name", label: "Item", kind: "text", maxLength: 200, hint: "For example: Split-type aircon, Bed frame." },
  { name: "category", label: "Category", kind: "text", maxLength: 100, optional: true },
  { name: "serial", label: "Serial number", kind: "text", maxLength: 100, optional: true },
  { name: "purchase_date", label: "Bought on", kind: "date", optional: true },
  { name: "purchase_cost", label: "Cost (₱)", kind: "money", optional: true },
  { name: "notes", label: "Notes", kind: "textarea", maxLength: 1000, wide: true, optional: true },
] as const;

/** Furniture and appliances of a unit or bed (rule 25). Office staff edit; an assigned caretaker reads. */
export async function AssetsCard({ place, canEdit }: { place: Place; canEdit: boolean }) {
  const supabase = await createClient();
  const { data: assets, error } = await supabase
    .from("assets")
    .select("*")
    .eq(place.kind === "unit" ? "unit_id" : "bed_id", place.id)
    .order("active", { ascending: false })
    .order("name");
  const ids = (assets ?? []).map((asset) => asset.id);
  const { data: log } = ids.length > 0 ? await supabase.from("asset_condition_log").select("id, asset_id, old_condition, new_condition, source, note, created_at").in("asset_id", ids).order("created_at", { ascending: false }).limit(200) : { data: [] };

  return (
    <Card className="space-y-4">
      <h2 className="text-lg font-medium">Furniture and appliances</h2>
      <p className="text-sm text-muted">An item&apos;s condition changes only through a move-in or move-out checklist, or a maintenance ticket.</p>
      {error ? (
        <p className="text-sm text-danger" role="alert">
          The list could not be loaded. Reload the page to try again.
        </p>
      ) : !assets || assets.length === 0 ? (
        <p className="text-sm text-muted">No items listed yet.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {assets.map((asset) => {
            const history = (log ?? []).filter((row) => row.asset_id === asset.id);
            return (
              <li key={asset.id} className={`space-y-2 px-4 py-3 text-sm ${asset.active ? "" : "text-muted"}`}>
                <p className="font-medium">
                  {asset.name}
                  {asset.active ? "" : " (removed)"}
                </p>
                <p>
                  Condition: <span className="font-medium">{ASSET_CONDITION_LABELS[asset.condition]}</span>
                  {asset.category ? ` · ${asset.category}` : ""}
                  {asset.serial ? ` · Serial ${asset.serial}` : ""}
                </p>
                {canEdit && (asset.purchase_date || asset.purchase_cost_centavos !== null) ? (
                  <p className="text-muted">
                    {asset.purchase_date ? `Bought ${formatManilaDay(asset.purchase_date)}` : "Purchase date not set"}
                    {asset.purchase_cost_centavos !== null ? ` · ${formatPesos(asset.purchase_cost_centavos)}` : ""}
                  </p>
                ) : null}
                {asset.notes ? <p className="whitespace-pre-line">{asset.notes}</p> : null}
                {history.length > 0 ? (
                  <details>
                    <summary className="flex min-h-11 cursor-pointer items-center text-brand">Condition history</summary>
                    <ol className="space-y-1">
                      {history.map((row) => (
                        <li key={row.id} className="border-l-2 border-line pl-3">
                          {row.old_condition ? `${ASSET_CONDITION_LABELS[row.old_condition]} → ` : ""}
                          <span className="font-medium">{ASSET_CONDITION_LABELS[row.new_condition]}</span>
                          <span className="text-muted">
                            {" "}
                            · {CONDITION_SOURCE_LABELS[row.source]} · {formatManilaDateTime(row.created_at)}
                          </span>
                          {row.note ? <span> · {row.note}</span> : null}
                        </li>
                      ))}
                    </ol>
                  </details>
                ) : null}
                {canEdit ? (
                  <details>
                    <summary className="flex min-h-11 cursor-pointer items-center text-brand">Edit or remove</summary>
                    <div className="space-y-4 pt-2">
                      <FieldsForm
                        action={saveAssetAction}
                        fields={ASSET_FIELDS}
                        values={{
                          name: asset.name,
                          category: asset.category,
                          serial: asset.serial,
                          purchase_date: asset.purchase_date ?? "",
                          purchase_cost: asset.purchase_cost_centavos === null ? "" : centavosToInput(asset.purchase_cost_centavos),
                          notes: asset.notes,
                        }}
                        hidden={{ id: asset.id }}
                        submitLabel="Save item"
                        idPrefix={`asset-${asset.id}`}
                        kind="secondary"
                      />
                      <ActionButton action={setAssetActiveAction} hidden={{ id: asset.id, active: asset.active ? "no" : "yes" }}>
                        {asset.active ? "Mark as removed" : "Put back on the list"}
                      </ActionButton>
                      <ActionButton action={deleteAssetAction} hidden={{ id: asset.id }} confirm={`Delete ${asset.name}? Use this only for an item added by mistake.`} pendingLabel="Deleting…">
                        Delete
                      </ActionButton>
                    </div>
                  </details>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {canEdit ? (
        <Fold title="Add an item">
          <FieldsForm action={saveAssetAction} fields={ASSET_FIELDS} hidden={{ kind: place.kind, place_id: place.id }} submitLabel="Add item" idPrefix="new-asset" />
        </Fold>
      ) : null}
    </Card>
  );
}

/** Rule 23: every key handed out, returned, lost or replaced. */
export async function KeysCard({ place, isOffice }: { place: Place; isOffice: boolean }) {
  const supabase = await createClient();
  const { data: log, error } = await supabase
    .from("key_log")
    .select("id, seq, key_label, action, to_whom, lease_id, note, occurred_at")
    .eq(place.kind === "unit" ? "unit_id" : "bed_id", place.id)
    .order("seq", { ascending: false })
    .limit(200);
  const keys = keyStates(log ?? []);
  const actions = isOffice ? KEY_ACTIONS : KEY_ACTIONS.filter((action) => action !== "lost");

  return (
    <Card className="space-y-4">
      <h2 className="text-lg font-medium">Keys</h2>
      {error ? (
        <p className="text-sm text-danger" role="alert">
          The key log could not be loaded. Reload the page to try again.
        </p>
      ) : keys.length === 0 ? (
        <p className="text-sm text-muted">No key has been recorded here yet.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line text-sm">
          {keys.map((key) => (
            <li key={key.label} className="px-4 py-3">
              <p className="font-medium">{key.label}</p>
              <p className={key.state === "lost" ? "text-danger" : "text-muted"}>
                {key.state === "out" ? `Out: ${key.holder || "holder not recorded"}${key.leaseId ? " (under the lease)" : ""}` : key.state === "lost" ? "Lost" : "With the office"} · since {formatManilaDateTime(key.at)}
              </p>
            </li>
          ))}
        </ul>
      )}
      <Fold title="Record a key">
        <FieldsForm
          action={recordKeyAction}
          fields={[
            { name: "label", label: "Which key", kind: "text", maxLength: 100, hint: "Use the same name each time, for example Main door 1." },
            { name: "action", label: "What happened", kind: "select", options: actions.map((action) => ({ value: action, label: KEY_ACTION_LABELS[action] })) },
            {
              name: "holder",
              label: "Handed to",
              kind: "select",
              options: [
                { value: "tenant", label: "The tenant of the active lease" },
                { value: "other", label: "Someone else" },
              ],
              hint: "Used when a key is handed out. A lease cannot be ended while a key handed to its tenant is still out.",
            },
            { name: "to_whom", label: "Name", kind: "text", maxLength: 200, optional: true, hint: "Needed when the key goes to someone else." },
            { name: "note", label: "Note", kind: "text", maxLength: 500, optional: true, wide: true },
          ]}
          values={{ action: "issued", holder: "tenant" }}
          hidden={{ kind: place.kind, place_id: place.id }}
          submitLabel="Record"
          idPrefix="key"
          kind="secondary"
        />
        {isOffice ? null : <p className="mt-2 text-xs text-muted">Only office staff can mark a key lost.</p>}
      </Fold>
      {log && log.length > 0 ? (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm text-brand">Key log</summary>
          <ol className="space-y-2 text-sm">
            {log.map((row) => (
              <li key={row.id} className="border-l-2 border-line pl-3">
                <p>
                  <span className="font-medium">{row.key_label}</span>: {KEY_ACTION_LABELS[row.action]}
                  {row.to_whom ? ` · ${row.to_whom}` : ""}
                </p>
                <p className="text-muted">{formatManilaDateTime(row.occurred_at)}</p>
                {row.note ? <p>{row.note}</p> : null}
              </li>
            ))}
          </ol>
        </details>
      ) : null}
    </Card>
  );
}

/** Rule 24: readings never go down; office staff turn one into a utility charge, once. */
export async function MetersCard({ unitId, viewerId, isOffice, byBed }: { unitId: string; viewerId: string; isOffice: boolean; byBed: boolean }) {
  const supabase = await createClient();
  const { data: readings, error } = await supabase
    .from("meter_readings")
    .select("*")
    .eq("unit_id", unitId)
    .order("read_date", { ascending: false })
    .order("seq", { ascending: false })
    .limit(60);
  const rows = readings ?? [];
  const links = new Map(await Promise.all(rows.filter((row) => row.photo_path).map(async (row) => [row.id, await signedUrl(supabase, row.photo_path as string)] as const)));
  const latestOf = new Map<string, string>();
  for (const row of rows) if (!latestOf.has(row.meter_type)) latestOf.set(row.meter_type, row.id);

  return (
    <Card className="space-y-4">
      <h2 className="text-lg font-medium">Meters</h2>
      {byBed ? <p className="text-sm text-muted">This unit is rented by the bed. Readings are kept here, but a charge is not made from them: the meter is shared.</p> : null}
      {error ? (
        <p className="text-sm text-danger" role="alert">
          The readings could not be loaded. Reload the page to try again.
        </p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted">No reading yet. The first reading of a meter is its starting point.</p>
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line text-sm">
          {rows.map((row) => {
            const used = row.previous_reading === null ? null : Number(row.reading) - Number(row.previous_reading);
            const link = links.get(row.id);
            return (
              <li key={row.id} className="space-y-1 px-4 py-3">
                <p className="font-medium">
                  {METER_TYPE_LABELS[row.meter_type]}: {Number(row.reading).toLocaleString("en", { maximumFractionDigits: 2 })} {METER_UNITS[row.meter_type]}
                </p>
                <p className="text-muted">
                  Read {formatManilaDay(row.read_date)}
                  {row.is_baseline ? " · Starting point" : used !== null ? ` · ${used.toLocaleString("en", { maximumFractionDigits: 2 })} ${METER_UNITS[row.meter_type]} used` : ""}
                  {row.charge_id ? " · Charged" : ""}
                </p>
                {row.note ? <p>{row.note}</p> : null}
                {row.photo_path ? (
                  link ? (
                    <a href={link} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-brand underline underline-offset-2">
                      Open the photo
                    </a>
                  ) : (
                    <p className="text-muted">A photo is attached. Office staff and the person who took it can open it.</p>
                  )
                ) : null}
                {isOffice && !row.is_baseline && !row.charge_id && !byBed && used !== null && used > 0 ? (
                  <ActionButton action={chargeMeterReadingAction} hidden={{ id: row.id }} confirm="Make one utility charge on the active lease from this reading?" pendingLabel="Charging…">
                    Charge the tenant
                  </ActionButton>
                ) : null}
                {isOffice && !row.charge_id && latestOf.get(row.meter_type) === row.id ? (
                  <ActionButton action={deleteMeterReadingAction} hidden={{ id: row.id }} confirm="Delete this reading? Use this only for a reading entered by mistake." pendingLabel="Deleting…">
                    Delete this reading
                  </ActionButton>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      <Fold title="Add a reading">
        <FieldsForm
          action={recordMeterReadingAction}
          fields={[
            { name: "meter_type", label: "Meter", kind: "select", options: METER_TYPES.map((type) => ({ value: type, label: METER_TYPE_LABELS[type] })) },
            { name: "reading", label: "Number on the meter", kind: "text", maxLength: 20, hint: "It cannot be lower than the reading before it." },
            { name: "read_date", label: "Date read", kind: "date", optional: true, hint: "Today when left empty." },
            { name: "note", label: "Note", kind: "text", maxLength: 500, optional: true },
          ]}
          values={{ meter_type: "electric" }}
          hidden={{ unit_id: unitId }}
          submitLabel="Save reading"
          idPrefix="meter"
          kind="secondary"
        >
          <PrivateFileField name="photo_path" ownerId={viewerId} folder="meters" label="Photo of the meter (optional)" hint="A JPG, PNG or WebP picture under 8 MB. It is kept private." id="meter-photo" />
          {isOffice ? (
            <label className="flex items-start gap-3 text-sm">
              <input type="checkbox" name="new_meter" className="mt-0.5 size-5 shrink-0" />
              <span>The meter was replaced: start again from this number. Say why in the note.</span>
            </label>
          ) : null}
        </FieldsForm>
      </Fold>
    </Card>
  );
}
