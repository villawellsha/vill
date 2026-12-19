import { Notice } from "@/components/ui";
import { requireAccess } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { MyEmployeeRecord } from "@/lib/supabase/database.types";

/**
 * The signed-in person's own employee record, for every /staff page.
 * A login needs no employee record (rule 53); without one there is nothing
 * to show, and the page says who to ask.
 */
export async function myRecord(): Promise<{ supabase: Awaited<ReturnType<typeof createClient>>; record: MyEmployeeRecord | null; viewerId: string }> {
  const viewer = await requireAccess("/staff");
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_employee_record");
  return { supabase, record: data ?? null, viewerId: viewer.id };
}

export function NoRecord() {
  return (
    <Notice tone="warn">
      Your login is not linked to an employee record yet, so there is nothing to show here. Ask HR to link it: give them the email address you sign in with.
    </Notice>
  );
}
