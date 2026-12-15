import "server-only";
import { getDb } from "./db";
import { scheduleMissedPull } from "./pull";
import { suite } from "./suite-app";

/**
 * Called when the Owner opens the dashboard or the entry page (SUITE-NOTES
 * section 4): a pull the Monday jobs missed is run after the response is sent.
 * With no source app linked this does nothing at all; it never fails a page.
 */
export async function catchUpPull(): Promise<void> {
  try {
    await scheduleMissedPull(await getDb(), suite);
  } catch {
    console.error("suite: the missed pull could not be scheduled.");
  }
}
