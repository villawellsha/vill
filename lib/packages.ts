import "server-only";

import { unstable_cache } from "next/cache";
import { bookingRuntime, fetchPackages, type LivePackage } from "./booking";

/** SPEC-07 section 3: the website may hold a copy of the packages for 10 minutes. */
const CACHE_SECONDS = 600;
/** A copy older than the cache time is only ever shown because a refresh failed: say when it is from. */
const STALE_AFTER_MS = CACHE_SECONDS * 1000;

// The website has no database, so the copy lives in Next's own server-side
// data cache. While a copy is fresh no request is made. When it is older than
// 10 minutes the next page build asks again; if that fails the old copy is
// kept. With no copy at all a failure is thrown, and caught below.
const cachedPackages = unstable_cache(
  async (address: string) => {
    const rt = bookingRuntime();
    if (!rt || rt.config.urls.book !== address) throw new Error("The link to the booking system is off.");
    return fetchPackages(rt);
  },
  ["suite-book-packages-v1"],
  { revalidate: CACHE_SECONDS },
);

export type LivePackages = {
  packages: LivePackage[];
  /** Set only when the copy is an old one, for example "Dec 15, 10:42 AM" (Manila). */
  asOf: string | null;
};

function manilaLabel(iso: string): string {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Manila",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  })
    .format(new Date(iso))
    .replace(/ /g, " ");
}

/**
 * The packages to show from the booking system, or null to show the content
 * file as it is: the link is off, the booking system has no packages, or it
 * did not answer and there is no earlier copy. Never throws.
 */
export async function getLivePackages(): Promise<LivePackages | null> {
  const rt = bookingRuntime();
  if (!rt) return null;
  try {
    const answer = await cachedPackages(rt.config.urls.book as string);
    if (answer.packages.length === 0) return null;
    const age = Date.now() - Date.parse(answer.fetchedAt);
    return { packages: answer.packages, asOf: age > STALE_AFTER_MS ? manilaLabel(answer.fetchedAt) : null };
  } catch {
    // Nothing a visitor typed is involved here, but keep the log to one plain line.
    console.error("Packages could not be read from the booking system and no earlier copy exists. Showing the content file.");
    return null;
  }
}
