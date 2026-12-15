import { suiteFetch } from "./fetch";
import { clockOf, type SuiteApp, type SuiteDb, type SuiteRuntime } from "./types";

// SPEC-07 section 4.3: the caller keeps the last good answer (in a table, not
// in memory) and falls back to it, with an "as of" time, when the neighbour
// does not answer.

export interface CachedRead<T> {
  /** The answer, fresh or remembered. Null when there is neither. */
  data: T | null;
  /** When `data` was fetched (UTC ISO). Null when there is no data. */
  asOf: string | null;
  /** True when the neighbour did not answer and `data` is the remembered copy: show the "as of" note. */
  stale: boolean;
}

export interface CachedReadOptions {
  /** Use the remembered answer without asking again while it is younger than this. Default 0 = always ask. */
  maxAgeMs?: number;
  now?: () => Date;
}

/**
 * Runs `fetcher`; on success stores and returns its answer; when it throws or
 * returns null/undefined, returns the last good answer with `stale: true`.
 * Never throws.
 */
export async function cachedRead<T>(db: SuiteDb, key: string, fetcher: () => Promise<T | null | undefined>, options: CachedReadOptions = {}): Promise<CachedRead<T>> {
  const now = options.now ? options.now() : new Date();
  let remembered: { data: T; asOf: string } | null = null;
  try {
    const row = await db.get<{ data: string; fetched_at: string }>("select data, fetched_at from suite_cache where key = $1", [key]);
    if (row) remembered = { data: JSON.parse(row.data) as T, asOf: row.fetched_at };
  } catch {
    // No usable copy.
  }
  if (remembered && options.maxAgeMs && now.getTime() - Date.parse(remembered.asOf) < options.maxAgeMs) {
    return { data: remembered.data, asOf: remembered.asOf, stale: false };
  }
  let fresh: T | null | undefined;
  try {
    fresh = await fetcher();
  } catch {
    fresh = null;
  }
  if (fresh === null || fresh === undefined) {
    return remembered ? { data: remembered.data, asOf: remembered.asOf, stale: true } : { data: null, asOf: null, stale: false };
  }
  const asOf = now.toISOString();
  try {
    await db.run(
      "insert into suite_cache (key, data, fetched_at) values ($1, $2, $3) on conflict (key) do update set data = excluded.data, fetched_at = excluded.fetched_at",
      [key, JSON.stringify(fresh), asOf],
    );
  } catch {
    // The answer is still good for this request.
  }
  return { data: fresh, asOf, stale: false };
}

/**
 * A signed GET to a neighbour with the fallback above. When the target has no
 * address, or SUITE_SECRET is unset, no request is made and the result is
 * empty (`data: null`), whatever was remembered: the link is off.
 */
export async function suiteRead<T>(db: SuiteDb, rt: SuiteRuntime, target: SuiteApp, path: string, options: { maxAgeMs?: number; validate?: (json: unknown) => boolean } = {}): Promise<CachedRead<T>> {
  if (!rt.config.urls[target] || !rt.config.secret) return { data: null, asOf: null, stale: false };
  return cachedRead<T>(
    db,
    `${target} ${path}`,
    async () => {
      const result = await suiteFetch<T>(rt, target, path);
      if (!result.ok) return null;
      if (options.validate && !options.validate(result.json)) return null;
      return result.json;
    },
    { maxAgeMs: options.maxAgeMs, now: () => clockOf(rt) },
  );
}

/** "10:42 AM" in Manila, for the "as of" note. */
export function asOfLabel(asOf: string | null): string {
  if (!asOf) return "";
  return new Intl.DateTimeFormat("en-PH", { timeZone: "Asia/Manila", hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(asOf));
}
