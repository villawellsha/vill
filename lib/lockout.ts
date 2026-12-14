// Login lockout: five failed attempts from one IP locks login for 15 minutes.
// Kept in the database, because a serverless host runs several copies of the app.
import { writeTx, type Db } from "./db-core";

export const MAX_FAILURES = 5;
export const LOCK_MS = 15 * 60 * 1000;

type Row = { failures: number; locked_until: number | string };

/** Minutes left on a lock, or 0 when login is allowed. */
export async function lockedMinutes(db: Db, ip: string, now = Date.now()): Promise<number> {
  const row = await db.get<Row>("select failures, locked_until from login_attempts where ip = $1", [ip]);
  const until = Number(row?.locked_until ?? 0);
  return until > now ? Math.ceil((until - now) / 60000) : 0;
}

export async function recordFailure(db: Db, ip: string, now = Date.now()): Promise<void> {
  await writeTx(db, async (t) => {
    const row = await t.get<Row>("select failures, locked_until from login_attempts where ip = $1", [ip]);
    // A lock that has run out starts the count again.
    const expired = row && Number(row.locked_until) !== 0 && Number(row.locked_until) <= now;
    let failures = (row && !expired ? row.failures : 0) + 1;
    let lockedUntil = 0;
    if (failures >= MAX_FAILURES) {
      lockedUntil = now + LOCK_MS;
      failures = 0;
    }
    await t.run(
      `insert into login_attempts (ip, failures, locked_until) values ($1, $2, $3)
       on conflict (ip) do update set failures = excluded.failures, locked_until = excluded.locked_until`,
      [ip, failures, lockedUntil],
    );
  });
}

export async function clearFailures(db: Db, ip: string): Promise<void> {
  await db.run("delete from login_attempts where ip = $1", [ip]);
}
