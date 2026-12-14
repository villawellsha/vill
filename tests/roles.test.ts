import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NOT_SIGNED_IN, VIEWER_REJECTED } from "@/lib/action";
import type { Db } from "@/lib/db-core";
import { weekOfInstant } from "@/lib/kpi/weeks";
import { seed } from "@/lib/seed";
import { authConfig, createSessionToken, SESSION_COOKIE, type Role } from "@/lib/session";
import { freshDb } from "./helpers";
import { testCookies } from "./setup";

// The real server actions, with the cookie jar and the database swapped for test ones.
const holder: { db: Db | null } = { db: null };
vi.mock("@/lib/db", () => ({ getDb: async () => holder.db }));

import * as entryActions from "@/app/(app)/entry/actions";
import * as metricActions from "@/app/(app)/metrics/actions";

const WEEK = weekOfInstant();

const form = (fields: Record<string, string>) => {
  const data = new FormData();
  for (const [k, v] of Object.entries(fields)) data.set(k, v);
  return data;
};
const IDLE = { ok: true, message: "" };
const CSV = `week_start,metric_key,value\n${WEEK},revenue,123\n`;

type Result = { ok: boolean; message: string };

/** Every data-changing server action, called with input that would succeed for the owner. */
const ACTIONS: Record<string, () => Promise<Result>> = {
  "entry/saveWeekAction": () => entryActions.saveWeekAction(IDLE, form({ week: WEEK, note: "viewer was here", "v:revenue": "123" })),
  "entry/previewImportAction": () => entryActions.previewImportAction(CSV),
  "entry/commitImportAction": () => entryActions.commitImportAction(CSV),
  "metrics/createMetricAction": () =>
    metricActions.createMetricAction(IDLE, form({ key: "pool_parties", name: "Pool parties", help: "", unit: "count", direction: "up", category: "ops", aggregation: "sum", placement: "none", target: "", alarm_weeks: "", sort: "500" })),
  "metrics/updateMetricAction": () =>
    metricActions.updateMetricAction(IDLE, form({ id: "1", name: "Renamed", help: "", unit: "peso", direction: "up", category: "revenue", aggregation: "sum", placement: "scorecard", target: "1", alarm_weeks: "", sort: "10", active: "on" })),
  "metrics/deleteMetricAction": () => metricActions.deleteMetricAction(IDLE, form({ id: "18" })),
  "metrics/saveOverrideAction": () => metricActions.saveOverrideAction(IDLE, form({ metric_id: "1", week: WEEK, target: "99999" })),
  "metrics/removeOverrideAction": () => metricActions.removeOverrideAction(IDLE, form({ metric_id: "1", week: WEEK })),
};

async function signIn(role: Role | null) {
  testCookies.clear();
  const config = authConfig();
  if (role && config.ready) testCookies.set(SESSION_COOKIE, await createSessionToken(role, config.secret));
}

const snapshot = async (db: Db) => ({
  metrics: await db.all("select * from metrics order by id"),
  entries: await db.all("select metric_id, week_start, value, source from entries order by metric_id, week_start"),
  overrides: await db.all("select metric_id, week_start, target from targets_override order by metric_id, week_start"),
  notes: await db.all("select week_start, text from notes order by week_start"),
});

beforeEach(async () => {
  holder.db = await freshDb();
  await seed(holder.db);
});

describe("roles", () => {
  it("this test covers every exported server action that changes data", () => {
    const root = path.resolve(import.meta.dirname, "..", "app");
    const files = (fs.readdirSync(root, { recursive: true }) as string[]).filter((f) => /(^|[\\/])actions\.ts$/.test(f) && !f.startsWith("login"));
    const exported = files.flatMap((file) => {
      const folder = path.basename(path.dirname(file));
      const source = fs.readFileSync(path.join(root, file), "utf8");
      return [...source.matchAll(/^export async function (\w+)/gm)].map((m) => `${folder}/${m[1]}`);
    });
    expect(exported.length).toBeGreaterThan(0);
    expect(Object.keys(ACTIONS).sort()).toEqual(exported.sort());
    // And every exported function is really what we call.
    expect(Object.keys({ ...entryActions }).sort()).toEqual(exported.filter((e) => e.startsWith("entry/")).map((e) => e.split("/")[1]).sort());
    expect(Object.keys({ ...metricActions }).sort()).toEqual(exported.filter((e) => e.startsWith("metrics/")).map((e) => e.split("/")[1]).sort());
  });

  for (const name of Object.keys(ACTIONS)) {
    it(`a viewer session is rejected by ${name}, and nothing changes`, async () => {
      const before = await snapshot(holder.db!);
      await signIn("viewer");
      expect(await ACTIONS[name]()).toEqual({ ok: false, message: VIEWER_REJECTED });
      expect(await snapshot(holder.db!)).toEqual(before);
    });

    it(`no session is rejected by ${name}, and nothing changes`, async () => {
      const before = await snapshot(holder.db!);
      await signIn(null);
      expect(await ACTIONS[name]()).toEqual({ ok: false, message: NOT_SIGNED_IN });
      testCookies.set(SESSION_COOKIE, "owner.99999999999999.deadbeef"); // a forged cookie
      expect(await ACTIONS[name]()).toEqual({ ok: false, message: NOT_SIGNED_IN });
      expect(await snapshot(holder.db!)).toEqual(before);
    });
  }

  it("the same calls succeed for the owner (so the rejections above mean something)", async () => {
    await signIn("owner");
    const before = await snapshot(holder.db!);
    for (const name of Object.keys(ACTIONS)) {
      const result = await ACTIONS[name]();
      expect(result, `${name}: ${result.message}`).toMatchObject({ ok: true });
    }
    expect(await snapshot(holder.db!)).not.toEqual(before);
    expect(await holder.db!.get("select value from entries e join metrics m on m.id = e.metric_id where m.key = 'revenue' and e.week_start = $1", [WEEK])).toEqual({ value: 123 });
    expect(await holder.db!.get("select name from metrics where id = 1")).toEqual({ name: "Renamed" });
    // Created, then deleted again (it had no data); the override was added, then removed.
    expect(await holder.db!.all("select 1 from metrics where key = 'pool_parties'")).toHaveLength(0);
    expect(await holder.db!.all("select 1 from targets_override where week_start = $1", [WEEK])).toHaveLength(0);
  });
});
