// Fixed lists shared by the server rules and the client forms.
export const PURPOSES = [
  { code: "guest_rooms", label: "Guest rooms" },
  { code: "event", label: "Function hall or event" },
  { code: "pool", label: "Pool" },
  { code: "kitchen", label: "Kitchen and coffee" },
  { code: "cleaning", label: "Cleaning" },
  { code: "other", label: "Other" },
] as const;
export type PurposeCode = (typeof PURPOSES)[number]["code"];
/** Posted by the shop link only (SPEC-07 6.3): never offered on the Use form. */
export const SHOP_SALE = { code: "shop_sale", label: "Shop sale" } as const;
export const purposeLabel = (code: string | null) => (code === SHOP_SALE.code ? SHOP_SALE.label : PURPOSES.find((p) => p.code === code)?.label ?? "");

export const ADJUST_REASONS = [
  { code: "damaged", label: "Damaged" },
  { code: "lost", label: "Lost" },
  { code: "retired", label: "Retired" },
  { code: "found", label: "Found" },
  { code: "entry_correction", label: "Entry correction" },
  { code: "other", label: "Other" },
] as const;
export const COUNT_REASON = "count variance";
