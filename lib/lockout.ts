// Login lockout: five failures from one IP locks login for 15 minutes. Kept in
// the database because a serverless host runs several copies of the app.
import { writeTx, type Db } from "./db-core";

export const MAX_FAILURES = 5;
export const LOCK_MS = 15 * 60 * 1000;

type Row = { failures: number; locked_until: string | null };

/** Minutes left on a lock, or 0 when login is allowed. */
export async function lockedMinutes(db: Db, ip: string, now = new Date()): Promise<number> {
  const row = await db.get<Row>("select failures, locked_until from login_attempts where ip = $1", [ip]);
  if (!row?.locked_until) return 0;
  const left = new Date(row.locked_until).getTime() - now.getTime();
  return left > 0 ? Math.ceil(left / 60000) : 0;
}

export async function recordFailure(db: Db, ip: string, now = new Date()): Promise<void> {
  await writeTx(db, async (t) => {
    const row = await t.get<Row>("select failures, locked_until from login_attempts where ip = $1", [ip]);
    // A lock that has run out starts the count again.
    const expired = !!row?.locked_until && new Date(row.locked_until).getTime() <= now.getTime();
    const failures = (row && !expired ? row.failures : 0) + 1;
    const lockedUntil = failures >= MAX_FAILURES ? new Date(now.getTime() + LOCK_MS).toISOString() : null;
    await t.run(
      `insert into login_attempts (ip, failures, locked_until) values ($1, $2, $3)
       on conflict (ip) do update set failures = excluded.failures, locked_until = excluded.locked_until`,
      [ip, failures >= MAX_FAILURES ? 0 : failures, lockedUntil],
    );
  });
}

export async function clearFailures(db: Db, ip: string): Promise<void> {
  await writeTx(db, (t) => t.run("delete from login_attempts where ip = $1", [ip]));
}
