"use client";

import { createBrowserClient } from "@supabase/ssr";
import { publicEnv } from "@/lib/env";
import type { Database } from "./database.types";
import { supabaseOptions } from "./options";

/** Browser client: publishable key, the person's own session, RLS applies. */
export function createClient() {
  const { supabaseUrl, supabaseKey } = publicEnv();
  return createBrowserClient<Database, "rentals">(supabaseUrl, supabaseKey, supabaseOptions);
}
