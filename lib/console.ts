import "server-only";
import type { User } from "./auth";
import { getDb } from "./db";
import { countNewEnquiries } from "./enquiries";
import { suite } from "./suite-app";
import { launcherUrl } from "./suite/session";

/** What the console frame shows around every page. Staff get no counts: their view has neither enquiries nor the banner. */
export async function shellData(user: User): Promise<{ newEnquiries: number; failedEvents: number; launcher: string | null }> {
  const launcher = launcherUrl(suite.runtime());
  if (user.role === "staff") return { newEnquiries: 0, failedEvents: 0, launcher };
  return { newEnquiries: await countNewEnquiries(await getDb()), failedEvents: await suite.failedEvents(), launcher };
}
