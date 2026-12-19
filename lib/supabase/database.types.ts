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

export type PropertyKind = "residential" | "commercial" | "mixed";
export type UnitType = "house" | "apartment" | "room" | "commercial";
export type RentMode = "whole" | "by_bed";
export type InventoryStatus = "draft" | "available" | "reserved" | "occupied" | "notice" | "maintenance" | "inactive";

export type OwnerRow = Timestamps & {
  id: string;
  name: string;
  contact: string;
  notes: string;
  created_by: string | null;
  updated_by: string | null;
};

export type PropertyRow = Timestamps & {
  id: string;
  name: string;
  owner_id: string | null;
  kind: PropertyKind;
  address: string;
  area: string;
  area_slug: string;
  latitude: number | null;
  longitude: number | null;
  house_rules: string;
  internal_notes: string;
  created_by: string | null;
  updated_by: string | null;
};

type PropertyWrite = {
  name?: string;
  owner_id?: string | null;
  kind?: PropertyKind;
  address?: string;
  area?: string;
  latitude?: number | null;
  longitude?: number | null;
  house_rules?: string;
  internal_notes?: string;
};

/** Rent, deposit months, advance months and holding fee: set on a unit or a bed (rule 11). */
type Terms = {
  monthly_rent_centavos: number | null;
  deposit_months: number;
  advance_months: number;
  holding_fee_centavos: number;
  bookable_online: boolean;
};

export type UnitRow = Timestamps &
  Terms & {
    id: string;
    property_id: string;
    code: string;
    name: string;
    type: UnitType;
    rent_mode: RentMode;
    floor_area_sqm: number | null;
    capacity: number | null;
    description: string;
    inclusions: string;
    status: InventoryStatus;
    available_from: string | null;
    published: boolean;
    created_by: string | null;
    updated_by: string | null;
  };

type UnitWrite = Partial<Terms> & {
  code?: string;
  name?: string;
  type?: UnitType;
  rent_mode?: RentMode;
  floor_area_sqm?: number | null;
  capacity?: number | null;
  description?: string;
  inclusions?: string;
};

export type BedRow = Timestamps &
  Terms & {
    id: string;
    unit_id: string;
    code: string;
    label: string;
    status: InventoryStatus;
    available_from: string | null;
    published: boolean;
    created_by: string | null;
    updated_by: string | null;
  };

type BedWrite = Partial<Terms> & { code?: string; label?: string };

export type UnitMediaRow = Timestamps & {
  id: string;
  unit_id: string | null;
  bed_id: string | null;
  path: string;
  thumb_path: string | null;
  caption: string;
  sort_order: number;
  is_cover: boolean;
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

export type StatusLogRow = Timestamps & {
  id: string;
  unit_id: string | null;
  bed_id: string | null;
  property_id: string;
  old_status: InventoryStatus | null;
  new_status: InventoryStatus;
  source: "created" | "manual" | "lease" | "reservation" | "derived" | "ticket" | "system";
  reason: string;
  actor_id: string | null;
};

export type ListingCategory = "house" | "commercial" | "bed";

/** One row of the view rentals.listings: a unit rented whole, or a bed, that a visitor may see (rule 4). */
export type ListingRow = {
  listing_id: string;
  kind: "unit" | "bed";
  unit_id: string;
  bed_id: string | null;
  property_id: string;
  title: string;
  unit_type: UnitType;
  category: ListingCategory;
  property_name: string;
  area: string;
  area_slug: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
  house_rules: string;
  description: string;
  inclusions: string;
  floor_area_sqm: number | null;
  capacity: number | null;
  monthly_rent_centavos: number;
  deposit_months: number;
  advance_months: number;
  holding_fee_centavos: number;
  books_online: boolean;
  status: "available" | "notice";
  available_from: string | null;
  cover_path: string | null;
};

export type ListingAreaRow = { area_slug: string; area: string; listing_count: number };

/** rentals.move_in_cost(): the breakdown of rule 44, in whole centavos. */
export type MoveInCost = {
  monthly_rent_centavos: number;
  deposit_months: number;
  advance_months: number;
  holding_fee_centavos: number;
  deposit_centavos: number;
  advance_centavos: number;
  first_rent_centavos: number;
  total_centavos: number;
  due_at_move_in_centavos: number;
};

export type FavoriteRow = Timestamps & {
  id: string;
  profile_id: string;
  unit_id: string | null;
  bed_id: string | null;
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
        Insert: PropertyWrite & { name: string };
        Update: PropertyWrite;
        Relationships: [];
      };
      owners: {
        Row: OwnerRow;
        Insert: { name: string; contact?: string; notes?: string };
        Update: { name?: string; contact?: string; notes?: string };
        Relationships: [];
      };
      units: {
        Row: UnitRow;
        Insert: UnitWrite & { property_id: string; code: string; name: string; type: UnitType };
        Update: UnitWrite & { published?: boolean };
        Relationships: [];
      };
      beds: {
        Row: BedRow;
        Insert: BedWrite & { unit_id: string; code: string; label: string };
        Update: BedWrite & { published?: boolean };
        Relationships: [];
      };
      status_log: {
        Row: StatusLogRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      favorites: {
        Row: FavoriteRow;
        Insert: { unit_id?: string | null; bed_id?: string | null };
        Update: never;
        Relationships: [];
      };
      unit_media: {
        Row: UnitMediaRow;
        Insert: { unit_id?: string | null; bed_id?: string | null; path: string; thumb_path?: string | null; caption?: string; sort_order?: number; is_cover?: boolean };
        Update: { caption?: string; sort_order?: number; is_cover?: boolean };
        Relationships: [];
      };
      property_staff: {
        Row: PropertyStaffRow;
        Insert: { property_id: string; profile_id: string };
        Update: never;
        Relationships: [];
      };
    };
    Views: {
      listings: { Row: ListingRow; Relationships: [] };
      listing_areas: { Row: ListingAreaRow; Relationships: [] };
    };
    Functions: {
      admin_set_role: {
        Args: { p_user_id: string; p_role: Role; p_hr_role: HrRole };
        Returns: Json;
      };
      set_settings: { Args: { p_values: Json }; Returns: number };
      is_assigned_to: { Args: { p_property_id: string }; Returns: boolean };
      ensure_profile: { Args: Record<never, never>; Returns: undefined };
      delete_property: { Args: { p_property_id: string }; Returns: undefined };
      search_listings: {
        Args: {
          p_area_slug?: string | null;
          p_category?: string | null;
          p_min_centavos?: number | null;
          p_max_centavos?: number | null;
          p_move_in?: string | null;
        };
        Returns: ListingRow[];
      };
      move_in_cost: { Args: { p_unit_id: string | null; p_bed_id: string | null }; Returns: MoveInCost | null };
      set_status: {
        Args: { p_unit_id: string | null; p_bed_id: string | null; p_status: string; p_reason: string };
        Returns: string;
      };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};
