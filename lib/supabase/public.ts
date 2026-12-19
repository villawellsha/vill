import "server-only";

import { createClient } from "@supabase/supabase-js";
import { io } from "next/cache";
import { publicEnv } from "@/lib/env";
import type { Database } from "./database.types";
import { supabaseOptions } from "./options";

/**
 * Server client for the public pages. It carries no session, so it always
 * reads as a visitor (`anon`): everyone, signed in or not, sees exactly what
 * rule 4 and the visitor policies allow.
 *
 * Nothing read through it is cached. Each request asks the database, so a
 * status change shows or hides a listing on the very next page load — well
 * inside the 60 seconds rule 4 allows — whatever caused the change (a screen,
 * the scheduled route, a webhook). `cache: "no-store"` says so explicitly.
 */
export async function createPublicClient() {
  const { supabaseUrl, supabaseKey } = publicEnv();
  // Request-time work: never part of a prerendered shell.
  await io();
  return createClient<Database, "rentals">(supabaseUrl, supabaseKey, {
    ...supabaseOptions,
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
  });
}
