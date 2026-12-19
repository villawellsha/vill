import "server-only";

import { privilegedConfigured, privilegedSql } from "@/lib/db/privileged";
import { siteUrl } from "@/lib/env";
import { getEmailProvider } from "./email";
import { notify, type NotifyInput } from "./notify";
import { notifyOffice, type OfficeMessage } from "./office";

/**
 * For Server Actions: tell a person, or the office, after a rule has already
 * succeeded. A message that cannot be written must not undo or hide the
 * action, so these never throw; they answer whether the message was saved,
 * and the caller says so on the screen when it was not. Nothing is logged:
 * an error here can hold personal details.
 */
export async function tell(input: NotifyInput): Promise<boolean> {
  if (!privilegedConfigured()) return false;
  try {
    await notify(privilegedSql(), input, { email: getEmailProvider(), siteUrl: siteUrl() });
    return true;
  } catch {
    return false;
  }
}

export async function tellOffice(message: OfficeMessage): Promise<boolean> {
  if (!privilegedConfigured()) return false;
  try {
    await notifyOffice(privilegedSql(), message, { email: getEmailProvider(), siteUrl: siteUrl() });
    return true;
  } catch {
    return false;
  }
}

/** A sentence for the screen when the person could not be told from here. */
export const NOT_TOLD = "They could not be notified from this site, so tell them directly.";
