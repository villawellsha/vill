import "server-only";

import { privilegedSql } from "@/lib/db/privileged";
import { siteUrl } from "@/lib/env";
import { getEmailProvider } from "./email";
import { notify, type NotifyInput, type NotifyResult } from "./notify";

/** notify() wired to the real database connection and email provider. */
export function sendNotification(input: NotifyInput): Promise<NotifyResult> {
  return notify(privilegedSql(), input, { email: getEmailProvider(), siteUrl: siteUrl() });
}

export type { NotifyInput, NotifyResult };
