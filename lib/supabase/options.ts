import { DB_SCHEMA } from "@/lib/env";

/** Shared by the browser and server clients: every query goes to schema `rentals`. */
export const supabaseOptions = {
  db: { schema: DB_SCHEMA },
} as const;
