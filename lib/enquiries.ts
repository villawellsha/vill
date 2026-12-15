// SPEC-07 section 6.1: enquiries sent by the website's contact form. The
// booking system is the record; the website's Google Sheet is only a backup.
// This is the one place a visitor's name and mobile cross between apps, and
// they only ever come in: nothing here is sent on to another app.
import { z } from "zod";
import { isDate } from "./dates";
import { insertId, RuleError, writeTx, type Db } from "./db-core";
import type { Enquiry, EnquiryStatus } from "./types";

export const ENQUIRY_STATUSES: EnquiryStatus[] = ["new", "replied", "booked", "closed"];
export const ENQUIRY_STATUS_LABEL: Record<EnquiryStatus, string> = { new: "New", replied: "Replied", booked: "Booked", closed: "Closed" };

const text = (label: string, max: number) =>
  z.string({ message: `${label} must be text.` }).trim().max(max, `${label} is too long.`).nullish().transform((v) => v ?? "");

const enquirySchema = z.object({
  name: z.string({ message: "The enquiry has no name." }).trim().min(1, "The enquiry has no name.").max(120, "The name is too long."),
  mobile: z.string({ message: "The enquiry has no mobile number." }).trim().min(1, "The enquiry has no mobile number.").max(40, "The mobile number is too long."),
  occasion: text("The occasion", 120),
  preferred_date: z.string({ message: "The preferred date must be a date like 2026-12-19, or left out." }).refine(isDate, "The preferred date must be a date like 2026-12-19, or left out.").nullish().transform((v) => v ?? null),
  guests: z.number({ message: "The number of guests must be a whole number, or left out." }).int("The number of guests must be a whole number, or left out.")
    .min(1, "The number of guests must be at least 1, or left out.").max(10000, "The number of guests is too large.").nullish().transform((v) => v ?? null),
  message: text("The message", 5000),
});

/** The same enquiry arriving again within this time is not stored twice (a visitor pressing Send twice, or a retried request). */
const REPEAT_MINUTES = 10;

/**
 * Stores an enquiry. Throws RuleError (the website gets 422) for one that
 * cannot be used. The reasons never repeat what the visitor typed.
 */
export async function createEnquiry(db: Db, raw: unknown, now: Date = new Date()): Promise<{ id: number; created: boolean }> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new RuleError("The enquiry is not in the expected form.");
  const parsed = enquirySchema.safeParse(raw);
  if (!parsed.success) throw new RuleError(parsed.error.issues[0].message);
  const e = parsed.data;
  return writeTx(db, async (t) => {
    const since = new Date(now.getTime() - REPEAT_MINUTES * 60000).toISOString();
    const same = await t.get<{ id: number }>(
      `select id from enquiries where name = $1 and mobile = $2 and occasion = $3 and message = $4
         and coalesce(preferred_date, '') = coalesce($5, '') and coalesce(guests, -1) = coalesce($6::int, -1) and created_at >= $7
       order by id limit 1`,
      [e.name, e.mobile, e.occasion, e.message, e.preferred_date, e.guests, since],
    );
    if (same) return { id: same.id, created: false };
    const stamp = now.toISOString();
    const id = await insertId(
      t,
      "insert into enquiries (name, mobile, occasion, preferred_date, guests, message, status, created_at, updated_at) values ($1, $2, $3, $4, $5, $6, 'new', $7, $7)",
      [e.name, e.mobile, e.occasion, e.preferred_date, e.guests, e.message, stamp],
    );
    return { id, created: true };
  });
}

/** Newest first. */
export async function listEnquiries(db: Db, filter: { status?: EnquiryStatus | "" } = {}): Promise<(Enquiry & { booking_code: string | null })[]> {
  return db.all(
    `select e.*, b.code as booking_code from enquiries e left join bookings b on b.id = e.booking_id
      where ($1::text is null or e.status = $1) order by e.created_at desc, e.id desc limit 300`,
    [filter.status || null],
  );
}

export async function getEnquiry(db: Db, id: number): Promise<Enquiry | undefined> {
  return db.get<Enquiry>("select * from enquiries where id = $1", [id]);
}

export async function countNewEnquiries(db: Db): Promise<number> {
  return (await db.get<{ n: number }>("select count(*)::int as n from enquiries where status = 'new'"))?.n ?? 0;
}

export type EnquiryUpdate = { status: EnquiryStatus; notes: string; handledBy?: string | null };

/** Staff set the status and keep notes. `handledBy` is the name of whoever saved it. */
export async function updateEnquiry(db: Db, id: number, input: EnquiryUpdate, now: Date = new Date()): Promise<void> {
  if (!ENQUIRY_STATUSES.includes(input.status)) throw new RuleError("Choose a status: new, replied, booked or closed.");
  const notes = String(input.notes ?? "").trim();
  if (notes.length > 2000) throw new RuleError("The notes are too long.");
  const by = String(input.handledBy ?? "").trim().slice(0, 80) || null;
  const result = await writeTx(db, (t) =>
    t.run("update enquiries set status = $1, notes = $2, handled_by = coalesce($3, handled_by), updated_at = $4 where id = $5", [input.status, notes || null, by, now.toISOString(), id]),
  );
  if (result.rowCount === 0) throw new RuleError("That enquiry was not found.");
}

/**
 * Called by createBooking inside its transaction: the enquiry becomes
 * "booked" and points at the booking, or the whole booking is rolled back.
 */
export async function linkEnquiryToBooking(t: Db, enquiryId: number, bookingId: number, stamp: string): Promise<void> {
  const result = await t.run("update enquiries set booking_id = $1, status = 'booked', updated_at = $2 where id = $3", [bookingId, stamp, enquiryId]);
  if (result.rowCount === 0) throw new RuleError("That enquiry was not found. Open the Enquiries page and start the booking again.");
}
