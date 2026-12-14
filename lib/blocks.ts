// Section 4.6: staff block a hall or the whole villa for a date and time range.
import { insertId, RuleError, writeTx, type Db } from "./db-core";
import { isDate, isTime } from "./dates";
import type { Booking } from "./types";

export type BlockInput = { hallId: number | null; startAt: string; endAt: string; reason: string };

const isDateTime = (v: string) => typeof v === "string" && v.length === 16 && v[10] === " " && isDate(v.slice(0, 10)) && isTime(v.slice(11));

export async function createBlock(db: Db, input: BlockInput, now: Date = new Date()): Promise<number> {
  const reason = String(input.reason ?? "").trim();
  if (!reason) throw new RuleError("Give the block a reason, for example maintenance or private use.");
  if (reason.length > 200) throw new RuleError("The reason is too long.");
  if (!isDateTime(input.startAt) || !isDateTime(input.endAt)) throw new RuleError("Enter a valid start and end date and time.");
  if (input.endAt <= input.startAt) throw new RuleError("The block must end after it starts.");
  return writeTx(db, async (t) => {
    if (input.hallId !== null) {
      const hall = await t.get<{ id: number }>("select id from halls where id = $1", [input.hallId]);
      if (!hall) throw new RuleError("That hall was not found.");
    }
    // A block cannot be created over an existing pending or confirmed booking of that space.
    const clashes = await t.all<Pick<Booking, "code" | "package_snapshot" | "start_at">>(
      `select code, package_snapshot, start_at from bookings
        where status in ('pending','confirmed') and start_at < $2 and end_at > $1
          and ($3::int is null or hall_id = $3::int)
        order by start_at limit 3`,
      [input.startAt, input.endAt, input.hallId],
    );
    if (clashes.length > 0) {
      const names = clashes.map((b) => `${b.code} (${b.package_snapshot})`).join(", ");
      throw new RuleError(`That time already has a booking: ${names}. Cancel or move the booking first, or choose another time.`);
    }
    return insertId(t, "insert into blocks (hall_id, start_at, end_at, reason, created_at) values ($1, $2, $3, $4, $5)", [
      input.hallId, input.startAt, input.endAt, reason, now.toISOString(),
    ]);
  });
}

export async function deleteBlock(db: Db, id: number): Promise<void> {
  await writeTx(db, async (t) => {
    await t.run("delete from blocks where id = $1", [id]);
  });
}
