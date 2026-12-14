"use client";

import { ActionForm, SubmitButton } from "@/components/action-form";
import { Field, Input, Select } from "@/components/ui/input";
import type { Metric } from "@/lib/kpi/types";
import { createMetricAction, deleteMetricAction, removeOverrideAction, saveOverrideAction, updateMetricAction } from "./actions";

const plain = (n: number | null) => (n === null ? "" : String(n));

type Values = Pick<Metric, "name" | "help" | "unit" | "direction" | "category" | "aggregation" | "placement" | "target" | "alarm_weeks" | "sort" | "active">;

const BLANK: Values = { name: "", help: "", unit: "count", direction: "up", category: "ops", aggregation: "sum", placement: "none", target: null, alarm_weeks: null, sort: 500, active: true };

/** The fields shared by "new metric" and "edit metric". `locked` greys out what a derived metric cannot change. */
function MetricFields({ id, values, locked, showActive, activeLocked }: { id: string; values: Values; locked: boolean; showActive: boolean; activeLocked: boolean }) {
  return (
    <>
      <Field label="Name" htmlFor={`${id}-name`}>
        <Input id={`${id}-name`} name="name" defaultValue={values.name} required maxLength={60} />
      </Field>
      <Field label="Help text" htmlFor={`${id}-help`} hint="One line on what to count." className="sm:col-span-2">
        <Input id={`${id}-help`} name="help" defaultValue={values.help ?? ""} maxLength={160} disabled={locked} />
      </Field>
      <Field label="Unit" htmlFor={`${id}-unit`}>
        <Select id={`${id}-unit`} name="unit" defaultValue={values.unit} disabled={locked}>
          <option value="peso">Peso (₱)</option>
          <option value="percent">Percent (0 to 100)</option>
          <option value="count">Count</option>
        </Select>
      </Field>
      <Field label="Better when" htmlFor={`${id}-direction`}>
        <Select id={`${id}-direction`} name="direction" defaultValue={values.direction} disabled={locked}>
          <option value="up">Higher</option>
          <option value="down">Lower</option>
        </Select>
      </Field>
      <Field label="Category" htmlFor={`${id}-category`}>
        <Select id={`${id}-category`} name="category" defaultValue={values.category} disabled={locked}>
          <option value="revenue">Revenue</option>
          <option value="cost">Costs</option>
          <option value="pipeline">Pipeline</option>
          <option value="ops">Operations</option>
        </Select>
      </Field>
      <Field label="Monthly figure" htmlFor={`${id}-aggregation`} hint={locked ? "Recalculated from monthly sums." : undefined}>
        <Select id={`${id}-aggregation`} name="aggregation" defaultValue={values.aggregation} disabled={locked}>
          <option value="sum">Sum of the weeks</option>
          <option value="average">Average of the weeks</option>
        </Select>
      </Field>
      <Field label="Placement" htmlFor={`${id}-placement`}>
        <Select id={`${id}-placement`} name="placement" defaultValue={values.placement}>
          <option value="scorecard">Scorecard (top row)</option>
          <option value="ops">Ops strip</option>
          <option value="none">Not on the dashboard</option>
        </Select>
      </Field>
      <Field label="Sort order" htmlFor={`${id}-sort`} hint="Lower comes first.">
        <Input id={`${id}-sort`} name="sort" defaultValue={values.sort} inputMode="numeric" className="num" disabled={locked} />
      </Field>
      <Field label="Constant target" htmlFor={`${id}-target`} hint="Empty = no target, never alarms.">
        <Input id={`${id}-target`} name="target" defaultValue={plain(values.target)} inputMode="decimal" className="num" />
      </Field>
      <Field label="Alarm after N weeks" htmlFor={`${id}-alarm`} hint="Empty = no alarm.">
        <Input id={`${id}-alarm`} name="alarm_weeks" defaultValue={plain(values.alarm_weeks)} inputMode="numeric" className="num" />
      </Field>
      {showActive && (
        <div className="flex items-end pb-2">
          <label className="flex items-center gap-2 text-sm">
            {activeLocked ? <input type="hidden" name="active" value="on" /> : null}
            <input type="checkbox" name={activeLocked ? undefined : "active"} defaultChecked={values.active} disabled={activeLocked} className="size-4 accent-[var(--primary)]" />
            Active
            {activeLocked && <span className="text-xs text-muted-foreground">(cannot be archived)</span>}
          </label>
        </div>
      )}
    </>
  );
}

const GRID = "grid gap-3 sm:grid-cols-2 lg:grid-cols-4";

export function NewMetricForm() {
  return (
    <ActionForm action={createMetricAction} className={GRID} resetOnSuccess>
      <Field label="Key" htmlFor="new-key" hint="Lowercase letters, digits, underscores. Cannot be changed later.">
        <Input id="new-key" name="key" required pattern="[a-z0-9_]{1,40}" maxLength={40} className="num" placeholder="pool_parties" autoCapitalize="none" spellCheck={false} />
      </Field>
      <MetricFields id="new" values={BLANK} locked={false} showActive={false} activeLocked={false} />
      <div className="col-span-full">
        <SubmitButton>Add metric</SubmitButton>
      </div>
    </ActionForm>
  );
}

export function EditMetricForm({ metric }: { metric: Metric }) {
  const derived = metric.kind === "derived";
  return (
    <ActionForm action={updateMetricAction} className={GRID}>
      <input type="hidden" name="id" value={metric.id} />
      <MetricFields id={`m${metric.id}`} values={metric} locked={derived} showActive activeLocked={derived || metric.system} />
      <div className="col-span-full">
        <SubmitButton>Save changes</SubmitButton>
      </div>
    </ActionForm>
  );
}

export function DeleteMetricForm({ metric }: { metric: Metric }) {
  return (
    <ActionForm action={deleteMetricAction} confirm={`Delete ${metric.name}? This cannot be undone.`}>
      <input type="hidden" name="id" value={metric.id} />
      <SubmitButton variant="outline" size="sm" pendingText="Deleting…">
        Delete metric
      </SubmitButton>
    </ActionForm>
  );
}

export type OverrideRow = { week: string; label: string; target: number };

export function Overrides({ metric, rows, unitHint }: { metric: Metric; rows: OverrideRow[]; unitHint: string }) {
  return (
    <div className="space-y-2">
      {rows.length === 0 && <p className="text-sm text-muted-foreground">No overrides. Every week uses the constant target.</p>}
      {rows.map((row) => (
        // Keyed on the week, which does not change when the target is saved.
        <div key={row.week} className="flex flex-wrap items-start gap-2">
          <ActionForm action={saveOverrideAction} className="flex flex-wrap items-center gap-2" messageClassName="basis-full">
            <input type="hidden" name="metric_id" value={metric.id} />
            <input type="hidden" name="week" value={row.week} />
            <span className="num w-44 text-sm">{row.label}</span>
            <label className="sr-only" htmlFor={`o-${metric.id}-${row.week}`}>
              Target for the week of {row.label}
            </label>
            <Input id={`o-${metric.id}-${row.week}`} name="target" defaultValue={String(row.target)} inputMode="decimal" className="num h-9 w-32" />
            <SubmitButton variant="outline" size="sm">
              Save
            </SubmitButton>
          </ActionForm>
          <ActionForm action={removeOverrideAction}>
            <input type="hidden" name="metric_id" value={metric.id} />
            <input type="hidden" name="week" value={row.week} />
            <SubmitButton variant="ghost" size="sm" pendingText="Removing…" aria-label={`Remove the override for the week of ${row.label}`}>
              Remove
            </SubmitButton>
          </ActionForm>
        </div>
      ))}
      <ActionForm action={saveOverrideAction} className="flex flex-wrap items-end gap-2 border-t border-border pt-3" messageClassName="basis-full" resetOnSuccess>
        <input type="hidden" name="metric_id" value={metric.id} />
        <Field label="Week (its Monday)" htmlFor={`on-${metric.id}-week`}>
          <Input id={`on-${metric.id}-week`} name="week" type="date" required className="num h-9 w-44 [color-scheme:dark]" />
        </Field>
        <Field label={`Target that week${unitHint}`} htmlFor={`on-${metric.id}-target`}>
          <Input id={`on-${metric.id}-target`} name="target" required inputMode="decimal" className="num h-9 w-32" />
        </Field>
        <SubmitButton variant="outline" size="sm">
          Add override
        </SubmitButton>
      </ActionForm>
    </div>
  );
}
