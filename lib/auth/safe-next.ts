const BLOCKED = ["/sign-in", "/sign-up", "/auth/"];

/**
 * The `next` address carried through sign-in. Only a plain path on this site
 * is accepted, so a crafted link cannot send someone to another site.
 */
export function safeNext(value: unknown): string | null {
  if (typeof value !== "string" || value.length === 0 || value.length > 500) return null;
  if (!value.startsWith("/") || value.startsWith("//")) return null;
  if (/[\\\u0000-\u001f]/.test(value)) return null;
  if (/%2f|%5c/i.test(value)) return null;
  let url: URL;
  try {
    url = new URL(value, "http://site.invalid");
  } catch {
    return null;
  }
  if (url.origin !== "http://site.invalid") return null;
  if (BLOCKED.some((prefix) => url.pathname === prefix || url.pathname.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`))) {
    return null;
  }
  return url.pathname + url.search;
}
