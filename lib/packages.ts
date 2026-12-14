// Admin edits to packages, time slots and settings. Existing bookings keep
// their own snapshots and totals, so nothing here ever changes a booking.
import { z } from "zod";
import { isTime } from "./dates";
import { insertId, RuleError, writeTx, type Db } from "./db-core";
import { setSetting } from "./settings";

const int = (label: string, min: number, max: number) =>
  z.number({ message: `${label}: enter a whole number.` }).int(`${label}: enter a whole number.`).min(min, `${label} must be at least ${min}.`).max(max, `${label} is too large.`);

const packageSchema = z
  .object({
    code: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9-]{1,19}$/, "Code: 2 to 20 lower-case letters, digits or dashes, starting with a letter."),
    name: z.string().trim().min(1, "Name is required.").max(80, "Name is too long."),
    group: z.enum(["celebrate", "stay"], { message: "Choose a group." }),
    summary: z.string().trim().max(300, "Summary is too long."),
    inclusions: z.array(z.string().trim().min(1).max(200)).max(20, "At most 20 inclusions."),
    hallId: z.number().int().nullable(),
    roomsNeeded: int("Rooms needed", 0, 50),
    pricing: z.enum(["flat", "per_guest", "base_plus_extra"], { message: "Choose how the price works." }),
    price: int("Price", 0, 10_000_000),
    baseGuests: int("Guests covered by the base price", 1, 1000).nullable(),
    extraGuestFee: int("Extra-guest fee", 0, 1_000_000).nullable(),
    minGuests: int("Fewest guests", 1, 1000),
    maxGuests: int("Most guests", 1, 1000),
    damageDeposit: int("Damage deposit", 0, 10_000_000),
    active: z.boolean(),
    sortOrder: int("Order", 0, 9999),
  })
  .refine((p) => p.maxGuests >= p.minGuests, "Most guests cannot be fewer than fewest guests.")
  .refine((p) => p.pricing !== "base_plus_extra" || (p.baseGuests !== null && p.extraGuestFee !== null), "For a base price plus extra guests, enter the guests covered and the extra-guest fee.");

export type PackageInput = z.input<typeof packageSchema>;

function parse<T>(schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw new RuleError(result.error.issues[0].message);
  return result.data;
}

/** Creates (id null) or updates a package. The code cannot change once made: links and bookings use it. */
export async function savePackage(db: Db, id: number | null, input: PackageInput): Promise<number> {
  const p = parse(packageSchema, input);
  const extra = p.pricing === "base_plus_extra";
  return writeTx(db, async (t) => {
    if (p.hallId !== null && !(await t.get("select id from halls where id = $1", [p.hallId]))) throw new RuleError("That hall was not found.");
    const values = [p.name, p.group, p.summary, JSON.stringify(p.inclusions), p.hallId, p.roomsNeeded, p.pricing, p.price,
      extra ? p.baseGuests : null, extra ? p.extraGuestFee : null, p.minGuests, p.maxGuests, p.damageDeposit, p.active ? 1 : 0, p.sortOrder];
    if (id === null) {
      if (await t.get("select id from packages where code = $1", [p.code])) throw new RuleError(`The code "${p.code}" is already used by another package.`);
      return insertId(
        t,
        `insert into packages (name, group_name, summary, inclusions, hall_id, rooms_needed, pricing, price, base_guests, extra_guest_fee,
           min_guests, max_guests, damage_deposit, active, sort_order, code, image)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, '')`,
        [...values, p.code],
      );
    }
    const result = await t.run(
      `update packages set name = $1, group_name = $2, summary = $3, inclusions = $4, hall_id = $5, rooms_needed = $6, pricing = $7, price = $8,
         base_guests = $9, extra_guest_fee = $10, min_guests = $11, max_guests = $12, damage_deposit = $13, active = $14, sort_order = $15
       where id = $16`,
      [...values, id],
    );
    if (result.rowCount === 0) throw new RuleError("That package was not found.");
    return id;
  });
}

/** "Delete": a package that a booking uses is only switched off; an unused one is removed with its slots. */
export async function removePackage(db: Db, id: number): Promise<"deleted" | "deactivated"> {
  return writeTx(db, async (t) => {
    if (await t.get("select id from bookings where package_id = $1 limit 1", [id])) {
      await t.run("update packages set active = 0 where id = $1", [id]);
      return "deactivated";
    }
    await t.run("delete from package_slots where package_id = $1", [id]);
    await t.run("delete from packages where id = $1", [id]);
    return "deleted";
  });
}

const slotSchema = z
  .object({
    label: z.string().trim().min(1, "Give the slot a label, like Day or Night.").max(40, "The label is too long."),
    start: z.string().refine(isTime, "Start: enter a time like 08:00."),
    end: z.string().refine(isTime, "End: enter a time like 14:00."),
    endsNextDay: z.boolean(),
    active: z.boolean(),
  })
  .refine((s) => s.endsNextDay || s.end > s.start, "The slot must end after it starts. Tick 'ends next day' for an overnight slot.");

export type SlotInput = z.input<typeof slotSchema>;

export async function saveSlot(db: Db, packageId: number, slotId: number | null, input: SlotInput): Promise<number> {
  const s = parse(slotSchema, input);
  return writeTx(db, async (t) => {
    if (!(await t.get("select id from packages where id = $1", [packageId]))) throw new RuleError("That package was not found.");
    const values = [s.label, s.start, s.end, s.endsNextDay ? 1 : 0, s.active ? 1 : 0];
    if (slotId === null) {
      return insertId(t, "insert into package_slots (label, start_time, end_time, ends_next_day, active, package_id) values ($1, $2, $3, $4, $5, $6)", [...values, packageId]);
    }
    const result = await t.run(
      "update package_slots set label = $1, start_time = $2, end_time = $3, ends_next_day = $4, active = $5 where id = $6 and package_id = $7",
      [...values, slotId, packageId],
    );
    if (result.rowCount === 0) throw new RuleError("That time slot was not found.");
    return slotId;
  });
}

export async function removeSlot(db: Db, slotId: number): Promise<"deleted" | "deactivated"> {
  return writeTx(db, async (t) => {
    if (await t.get("select id from bookings where slot_id = $1 limit 1", [slotId])) {
      await t.run("update package_slots set active = 0 where id = $1", [slotId]);
      return "deactivated";
    }
    await t.run("delete from package_slots where id = $1", [slotId]);
    return "deleted";
  });
}

const settingsSchema = z.object({
  gcashNumber: z.string().trim().min(1, "Enter the GCash number.").max(30, "The GCash number is too long.").regex(/^[0-9+ ()-]+$/, "The GCash number can only have digits, spaces, + and dashes."),
  gcashName: z.string().trim().min(1, "Enter the GCash account name.").max(80, "The account name is too long."),
  depositPercent: int("Deposit percent", 1, 100),
  fullPaymentDays: int("Full-payment days", 0, 60),
  prepMinutes: int("Preparation minutes", 0, 1440),
  guestRoomsTotal: int("Total guest rooms", 0, 100),
  maxDaysAhead: int("Days ahead", 1, 730),
});

export type SettingsInput = z.input<typeof settingsSchema>;

export async function saveSettings(db: Db, input: SettingsInput): Promise<void> {
  const s = parse(settingsSchema, input);
  await writeTx(db, async (t) => {
    await setSetting(t, "gcash_number", s.gcashNumber);
    await setSetting(t, "gcash_name", s.gcashName);
    await setSetting(t, "deposit_percent", String(s.depositPercent));
    await setSetting(t, "full_payment_days", String(s.fullPaymentDays));
    await setSetting(t, "prep_minutes", String(s.prepMinutes));
    await setSetting(t, "guest_rooms_total", String(s.guestRoomsTotal));
    await setSetting(t, "max_days_ahead", String(s.maxDaysAhead));
  });
}
