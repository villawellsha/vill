/**
 * Hand-written to match supabase/migrations. Keep in step with the SQL:
 * each migration that adds a table or function adds it here.
 */
import type { HrRole, Role } from "@/lib/auth/roles";

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

type Timestamps = { created_at: string; updated_at: string };

export type ProfileRow = Timestamps & {
  id: string;
  email: string | null;
  full_name: string;
  mobile: string;
  role: Role;
  hr_role: HrRole;
  created_by: string | null;
  updated_by: string | null;
};

export type AuditLogRow = Timestamps & {
  id: string;
  actor_id: string | null;
  actor_role: string | null;
  action: string;
  table_name: string | null;
  record_id: string | null;
  before: Json | null;
  after: Json | null;
  note: string | null;
};

export type Database = {
  rentals: {
    Tables: {
      profiles: {
        Row: ProfileRow;
        Insert: never;
        Update: { full_name?: string; mobile?: string };
        Relationships: [];
      };
      audit_log: {
        Row: AuditLogRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: Record<never, never>;
    Functions: {
      admin_set_role: {
        Args: { p_user_id: string; p_role: Role; p_hr_role: HrRole };
        Returns: Json;
      };
      ensure_profile: { Args: Record<never, never>; Returns: undefined };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};
