import { isTileApp, LAUNCHER_PATH, mayOpenApp, NO_ACCESS, ROLE_APPS, type TileApp } from "./suite-access";
import type { SuiteConfig } from "./suite/config";
import type { SuiteRole, SuiteSession } from "./suite/session";
import type { Suite } from "./suite/suite";

// What the launcher at /suite shows (SPEC-07 section 5). Every read from a
// neighbour is optional: a neighbour being down gives a calm state, never an error.

export const TILE_INFO: Record<TileApp, { label: string; blurb: string }> = {
  book: { label: "Bookings", blurb: "Reservations, payments and enquiries" },
  stock: { label: "Supplies", blurb: "Stockroom, receipts and counts" },
  shop: { label: "Shop", blurb: "Orders and products" },
  hr: { label: "HR", blurb: "Staff, attendance and leave" },
  kpi: { label: "Dashboard", blurb: "The week against its targets" },
};

export type Tile = { app: TileApp; label: string; blurb: string; href: string };

/**
 * One tile per app the role may open. A tile's link carries no token: the
 * 60-second token is made when the tile is tapped (openTile), so a launcher
 * left open all morning still works.
 */
export function tilesFor(role: SuiteRole, config: SuiteConfig): Tile[] {
  return ROLE_APPS[role]
    .filter((app) => mayOpenApp(role, app, config))
    .map((app) => ({ app, ...TILE_INFO[app], href: app === "kpi" ? "/" : `${LAUNCHER_PATH}/open/${app}` }));
}

/**
 * Where a tapped tile leads: the app's enter address with a fresh single-use
 * token, the dashboard itself, or back to the launcher when the person is not
 * signed in or the role may not open that app.
 */
export async function openTile(suite: Pick<Suite, "runtime" | "enterUrl">, session: Pick<SuiteSession, "role" | "name"> | null, app: unknown): Promise<string> {
  if (!session) return LAUNCHER_PATH;
  if (!isTileApp(app) || !mayOpenApp(session.role, app, suite.runtime().config)) return NO_ACCESS;
  if (app === "kpi") return "/";
  try {
    return (await suite.enterUrl({ role: session.role, name: session.name, target: app })) ?? NO_ACCESS;
  } catch {
    return NO_ACCESS;
  }
}

/** ok = fresh; stale = the neighbour did not answer and this is the remembered copy; down = nothing to show; off = no link. */
export type ReadState = "ok" | "stale" | "down" | "off";

const linkOff = (config: SuiteConfig, app: "hr" | TileApp) => app === "kpi" || !config.urls[app] || !config.secret;

export const STAFF_MAX_AGE_MS = 60 * 60 * 1000;
const NAME_MAX = 80;

/** Display names for the login form's picker, from hr's staff list, remembered for 1 hour (section 6.5). */
export async function launcherStaff(suite: Pick<Suite, "runtime" | "read">): Promise<{ names: string[]; state: ReadState; asOf: string | null }> {
  if (linkOff(suite.runtime().config, "hr")) return { names: [], state: "off", asOf: null };
  const read = await suite.read<{ staff: unknown[] }>("hr", "/api/suite/staff", {
    maxAgeMs: STAFF_MAX_AGE_MS,
    validate: (json) => Array.isArray((json as { staff?: unknown } | null)?.staff),
  });
  if (!read.data) return { names: [], state: "down", asOf: null };
  const names = new Set<string>();
  for (const person of read.data.staff) {
    const name = (person as { display_name?: unknown } | null)?.display_name;
    if (typeof name === "string" && name.trim() && name.trim().length <= NAME_MAX) names.add(name.trim());
  }
  return { names: [...names].sort((a, b) => a.localeCompare(b)), state: read.stale ? "stale" : "ok", asOf: read.asOf };
}

export const SUMMARY_MAX_AGE_MS = 60 * 1000;
const LINE_MAX = 120;

export type TileSummary = { state: ReadState; line: string | null; asOf: string | null };

/** A neighbour's one-line summary for its tile: 3 seconds at most, remembered for a minute, last good line when it is down. */
export async function tileSummary(suite: Pick<Suite, "runtime" | "fetch" | "cached">, app: Exclude<TileApp, "kpi">, options: { timeoutMs?: number } = {}): Promise<TileSummary> {
  if (linkOff(suite.runtime().config, app)) return { state: "off", line: null, asOf: null };
  try {
    const read = await suite.cached<{ line: string }>(
      `${app} /api/suite/summary`,
      async () => {
        const result = await suite.fetch<{ line?: unknown }>(app, "/api/suite/summary", { timeoutMs: options.timeoutMs });
        if (!result.ok || typeof result.json?.line !== "string") return null;
        return { line: result.json.line.trim().slice(0, LINE_MAX) };
      },
      { maxAgeMs: SUMMARY_MAX_AGE_MS },
    );
    if (!read.data) return { state: "down", line: null, asOf: null };
    return { state: read.stale ? "stale" : "ok", line: read.data.line, asOf: read.asOf };
  } catch {
    return { state: "down", line: null, asOf: null };
  }
}
