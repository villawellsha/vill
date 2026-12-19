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

export type SettingRow = Timestamps & {
  id: string;
  key: string;
  value: Json;
  is_public: boolean;
  created_by: string | null;
  updated_by: string | null;
};

export type NotificationRow = Timestamps & {
  id: string;
  user_id: string;
  kind: string;
  title: string;
  body: string;
  link: string | null;
  dedupe_key: string | null;
  email_status: "not_requested" | "not_configured" | "pending" | "sent" | "failed";
  read_at: string | null;
};

export type PropertyRow = Timestamps & {
  id: string;
  name: string;
  created_by: string | null;
  updated_by: string | null;
};

export type PropertyStaffRow = Timestamps & {
  id: string;
  property_id: string;
  profile_id: string;
  created_by: string | null;
  updated_by: string | null;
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
      settings: {
        Row: SettingRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      notifications: {
        Row: NotificationRow;
        Insert: never;
        Update: { read_at?: string | null };
        Relationships: [];
      };
      properties: {
        Row: PropertyRow;
        Insert: { name: string };
        Update: { name?: string };
        Relationships: [];
      };
      property_staff: {
        Row: PropertyStaffRow;
        Insert: { property_id: string; profile_id: string };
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
      set_settings: { Args: { p_values: Json }; Returns: number };
      is_assigned_to: { Args: { p_property_id: string }; Returns: boolean };
      ensure_profile: { Args: Record<never, never>; Returns: undefined };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};
