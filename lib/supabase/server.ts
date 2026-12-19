import "server-only";

import { createServerClient } from "@supabase/ssr";
import { io } from "next/cache";
import { cookies } from "next/headers";
import { publicEnv } from "@/lib/env";
import type { Database } from "./database.types";
import { supabaseOptions } from "./options";

/**
 * Server client acting as the signed-in person (publishable key + cookie
 * session). Row Level Security applies. Make a new one for every request.
 */
export async function createClient() {
  const { supabaseUrl, supabaseKey } = publicEnv();
  const cookieStore = await cookies();
  // The auth client reads the clock and talks to the network: this is
  // request-time work and must never be captured in a prerendered shell.
  await io();
  return createServerClient<Database, "rentals">(supabaseUrl, supabaseKey, {
    ...supabaseOptions,
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Server Components cannot write cookies. The proxy refreshes the
          // session on every request, so nothing is lost here.
        }
      },
    },
  });
}

export type ServerSupabase = Awaited<ReturnType<typeof createClient>>;
