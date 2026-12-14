"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { fields, ownerAction } from "@/lib/action";
import { getDb } from "@/lib/db";
import { RuleError } from "@/lib/db-core";
import { parseEntry } from "@/lib/kpi/format";
import { createMetric, deleteMetric, removeOverride, saveOverride, updateMetric, type MetricInput } from "@/lib/metrics";
import type { ActionResult } from "@/lib/utils";

const FIELDS = ["name", "help", "unit", "direction", "category", "aggregation", "placement", "target", "alarm_weeks", "sort"] as const;
const idSchema = z.string().regex(/^\d{1,9}$/, "Choose a metric.").transform(Number);

function metricInput(data: FormData): MetricInput {
  const f = fields(data, FIELDS);
  return { ...f, help: f.help || null, target: f.target || null, alarm_weeks: f.alarm_weeks || null, sort: f.sort || "0", active: data.get("active") === "on" };
}

const done = () => revalidatePath("/", "layout");

export async function createMetricAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return ownerAction(async () => {
    const input = metricInput(data);
    await createMetric(await getDb(), { ...input, active: true, key: fields(data, ["key"]).key });
    done();
    return { ok: true, message: `${input.name} was added. It is on the entry form now.` };
  });
}

export async function updateMetricAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return ownerAction(async () => {
    await updateMetric(await getDb(), idSchema.parse(fields(data, ["id"]).id), metricInput(data));
    done();
    return { ok: true, message: "The dashboard is up to date." };
  });
}

export async function deleteMetricAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return ownerAction(async () => {
    await deleteMetric(await getDb(), idSchema.parse(fields(data, ["id"]).id));
    done();
    return { ok: true, message: "Metric deleted." };
  });
}

export async function saveOverrideAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return ownerAction(async () => {
    const f = fields(data, ["metric_id", "week", "target"]);
    const target = parseEntry(f.target);
    if (target === null) throw new RuleError("Enter the target for that week.");
    if (target === "invalid") throw new RuleError(/^\s*[₱]?\s*-/.test(f.target) ? "Target cannot be negative." : `"${f.target}" is not a number.`);
    await saveOverride(await getDb(), idSchema.parse(f.metric_id), f.week, target);
    done();
    return { ok: true, message: `Target for the week of ${f.week} set.` };
  });
}

export async function removeOverrideAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  return ownerAction(async () => {
    const f = fields(data, ["metric_id", "week"]);
    await removeOverride(await getDb(), idSchema.parse(f.metric_id), f.week);
    done();
    return { ok: true, message: "Override removed. The constant target applies again." };
  });
}
