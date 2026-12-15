// A small stand-in for next/cache in tests. Like the real unstable_cache when
// a page is being prerendered: a fresh entry is returned without calling the
// function; a stale entry is refreshed, and kept when the refresh fails; with
// no entry a failure is thrown to the caller.

type Entry = { value: unknown; at: number };
const store = new Map<string, Entry>();
let now = 0;

export function resetCache() {
  store.clear();
  now = 0;
}

export function advanceSeconds(seconds: number) {
  now += seconds;
}

export function unstable_cache<A extends unknown[], R>(
  fn: (...args: A) => Promise<R>,
  keyParts: string[] = [],
  options: { revalidate?: number } = {},
) {
  return async (...args: A): Promise<R> => {
    const key = JSON.stringify([keyParts, args]);
    const entry = store.get(key);
    const maxAge = options.revalidate ?? Infinity;
    if (entry && now - entry.at < maxAge) return entry.value as R;
    try {
      const value = await fn(...args);
      store.set(key, { value, at: now });
      return value;
    } catch (error) {
      if (entry) return entry.value as R;
      throw error;
    }
  };
}
