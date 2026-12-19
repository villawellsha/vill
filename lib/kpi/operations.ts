import type { OperationsDashboard } from "@/lib/supabase/database.types";
import type { ServerSupabase } from "@/lib/supabase/server";

/**
 * The operations dashboard (SPEC §6.3). Rule 70: its figures come from this
 * one function, which asks one database function. The database leaves the
 * money figures out for a caretaker and counts only their properties.
 */
export async function operationsDashboard(client: ServerSupabase): Promise<OperationsDashboard | null> {
  const { data, error } = await client.rpc("operations_dashboard");
  if (error || !data || typeof data !== "object") return null;
  return data as OperationsDashboard;
}
