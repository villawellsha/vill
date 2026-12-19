import type { Sql } from "@/lib/db/sql";
import { notify, type NotifyDeps, type NotifyInput } from "./notify";

export type OfficeMessage = Omit<NotifyInput, "userId">;

/**
 * The same message to every office staff member (staff and admin), each
 * through notify(), so the de-duplication key holds per person.
 * Returns how many people it was newly written for.
 */
export async function notifyOffice(sql: Sql, message: OfficeMessage, deps: NotifyDeps): Promise<number> {
  const people = await sql.query<{ id: string }>("select id from rentals.profiles where role in ('staff', 'admin') order by id");
  let written = 0;
  for (const person of people) {
    const result = await notify(sql, { ...message, userId: person.id }, deps);
    if (result.status === "created") written += 1;
  }
  return written;
}
