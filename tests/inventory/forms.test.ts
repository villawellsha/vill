import { describe, expect, it } from "vitest";
import { decideAccess } from "@/lib/auth/access";
import { dbMessage } from "@/lib/inventory/errors";
import { BED_FIELDS, PROPERTY_FIELDS, UNIT_FIELDS, checkProperty, checkTerms, checkUnit, fieldValues, parseFields, termColumns } from "@/lib/inventory/forms";
import { fitWithin, isMediaPath, mediaPath, publicPhotoUrl } from "@/lib/inventory/media";

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(values)) data.set(name, value);
  return data;
}

const unit = { code: "A-1", name: "Unit one", type: "apartment", rent_mode: "whole", deposit_months: "2", advance_months: "1" };

describe("inventory forms", () => {
  it("pesos become whole centavos, and an empty holding fee is zero", () => {
    const parsed = parseFields(UNIT_FIELDS, form({ ...unit, monthly_rent: "12,500.50", holding_fee: "" }));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(termColumns(parsed.data)).toEqual({
      monthly_rent_centavos: 1_250_050,
      deposit_months: 2,
      advance_months: 1,
      holding_fee_centavos: 0,
      bookable_online: false,
    });
  });

  it("a missing name or code, a bad code and a bad amount each get a plain message, and what was typed is kept", () => {
    const parsed = parseFields(UNIT_FIELDS, form({ ...unit, code: "#1", name: " ", monthly_rent: "twelve" }));
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.errors.name).toBe("Enter a name.");
    expect(parsed.errors.code).toMatch(/letters, digits/);
    expect(parsed.errors.monthly_rent).toMatch(/pesos/);
    expect(parsed.values.monthly_rent).toBe("twelve");
  });

  it("deposit and advance months are whole numbers from 0 to 24", () => {
    const parsed = parseFields(BED_FIELDS, form({ code: "1", label: "Lower", deposit_months: "25", advance_months: "1.5" }));
    expect(parsed.ok).toBe(false);
    if (parsed.ok) return;
    expect(parsed.errors.deposit_months).toBe("Enter 24 or less.");
    expect(parsed.errors.advance_months).toBe("Enter a whole number.");
  });

  it("the holding fee needs a rent and cannot be more than it", () => {
    expect(checkTerms({ monthly_rent: null, holding_fee: 100 })).toHaveProperty("holding_fee");
    expect(checkTerms({ monthly_rent: 100, holding_fee: 101 })).toHaveProperty("holding_fee");
    expect(checkTerms({ monthly_rent: 100, holding_fee: 100 })).toEqual({});
  });

  it("a commercial space cannot be rented by the bed", () => {
    expect(checkUnit({ type: "commercial", rent_mode: "by_bed", monthly_rent: null, holding_fee: 0 })).toHaveProperty("rent_mode");
  });

  it("the map point is both numbers or neither, within the globe", () => {
    const half = parseFields(PROPERTY_FIELDS, form({ name: "P", kind: "residential", latitude: "14.5" }));
    expect(half.ok && checkProperty(half.data)).toHaveProperty("longitude");
    const off = parseFields(PROPERTY_FIELDS, form({ name: "P", kind: "residential", latitude: "91", longitude: "121" }));
    expect(off.ok).toBe(false);
    const none = parseFields(PROPERTY_FIELDS, form({ name: "P", kind: "residential" }));
    expect(none.ok && checkProperty(none.data)).toEqual({});
    expect(none.ok && none.data.owner_id).toBeNull();
  });

  it("long text keeps its line breaks", () => {
    const parsed = parseFields(PROPERTY_FIELDS, form({ name: "P", kind: "mixed", house_rules: "No smoking.\r\nQuiet after 10." }));
    expect(parsed.ok && parsed.data.house_rules).toBe("No smoking.\nQuiet after 10.");
  });

  it("a stored row is shown back as typed text", () => {
    const values = fieldValues(UNIT_FIELDS, { code: "A-1", monthly_rent_centavos: 1_250_050, holding_fee_centavos: 0, deposit_months: 2, bookable_online: true, capacity: null });
    expect(values).toMatchObject({ code: "A-1", monthly_rent: "12500.50", holding_fee: "0.00", deposit_months: "2", bookable_online: "on", capacity: "" });
  });
});

describe("photo names and addresses", () => {
  const parent = "3f0e8a52-0f1c-4a55-9b1e-0d5a3c6f7a11";
  const file = "9a1b2c3d-0f1c-4a55-9b1e-0d5a3c6f7a22";

  it("a photo is stored under its unit or bed with a new random name", () => {
    expect(mediaPath(parent, "photos", file)).toBe(`${parent}/photos/${file}.jpg`);
    expect(() => mediaPath("../x", "photos", file)).toThrow();
    expect(isMediaPath(`${parent}/photos/${file}.jpg`, "photos")).toBe(true);
    expect(isMediaPath(`${parent}/photos/${file}.jpg`, "thumbs")).toBe(false);
    expect(isMediaPath(`${parent}/photos/../${file}.jpg`, "photos")).toBe(false);
    expect(isMediaPath(`${parent}/photos/My Passport.jpg`, "photos")).toBe(false);
    expect(isMediaPath(`${parent}/photos/${file}.jpg.exe`, "photos")).toBe(false);
  });

  it("the public address is built only for our own paths", () => {
    expect(publicPhotoUrl("https://x.supabase.co/", `${parent}/thumbs/${file}.jpg`)).toBe(
      `https://x.supabase.co/storage/v1/object/public/rentals-public/${parent}/thumbs/${file}.jpg`,
    );
    expect(publicPhotoUrl("https://x.supabase.co", "javascript:alert(1)")).toBeNull();
    expect(publicPhotoUrl(null, `${parent}/photos/${file}.jpg`)).toBeNull();
  });

  it("photos are made smaller, never larger, keeping their shape", () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000, 480)).toEqual({ width: 360, height: 480 });
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });
});

describe("database refusals in plain words", () => {
  it("a rule function's own sentence is shown as it is", () => {
    expect(dbMessage({ code: "P0001", message: "Cannot publish: add a description first." })).toBe("Cannot publish: add a description first.");
  });
  it("Postgres's own wording is never shown", () => {
    expect(dbMessage({ code: "42501", message: 'new row violates row-level security policy for table "units"' })).toBe("Your role does not allow this.");
    expect(dbMessage({ code: "23505", message: 'duplicate key value violates unique constraint "units_property_code_unique"' })).toMatch(/already uses that code/);
    expect(dbMessage({ code: "XX000", message: "internal" })).toBe("Nothing was saved. Try again.");
  });
});

describe("inventory access by role", () => {
  const who = (role: "tenant" | "employee" | "caretaker" | "staff" | "admin") => ({ role, hrRole: "none" as const });
  it("a caretaker opens Inventory but not Owners; tenants and employees open neither", () => {
    expect(decideAccess("/admin/inventory", who("caretaker"))).toBe("allow");
    expect(decideAccess("/admin/inventory/units/abc", who("caretaker"))).toBe("allow");
    expect(decideAccess("/admin/inventory/owners", who("caretaker"))).toBe("forbidden");
    expect(decideAccess("/admin/inventory/owners", who("staff"))).toBe("allow");
    expect(decideAccess("/admin/inventory/owners", who("admin"))).toBe("allow");
    expect(decideAccess("/admin/inventory", who("tenant"))).toBe("forbidden");
    expect(decideAccess("/admin/inventory", who("employee"))).toBe("forbidden");
    expect(decideAccess("/admin/inventory", null)).toBe("sign-in");
  });
});
