// Login lockout: five failures from one IP locks login for 15 minutes. Kept
// in the database because a serverless host runs several copies of the app.
import { transaction, type Db } from "./db-core";

export const MAX_FAILURES = 5;
export const LOCK_MS = 15 * 60 * 1000;

/** Minutes left on a lock, or 0 when login is allowed. */
export async function lockedMinutes(db: Db, ip: string, now = Date.now()): Promise<number> {
  const row = await db.get<{ locked_until: number }>("select locked_until from login_attempts where ip = $1", [ip]);
  const until = Number(row?.locked_until ?? 0);
  return until > now ? Math.ceil((until - now) / 60000) : 0;
}

export async function recordFailure(db: Db, ip: string, now = Date.now()): Promise<void> {
  await transaction(db, async (t) => {
    const row = await t.get<{ failures: number; locked_until: number }>("select failures, locked_until from login_attempts where ip = $1", [ip]);
    // A lock that has run out starts the count again.
    let failures = row && !(Number(row.locked_until) !== 0 && Number(row.locked_until) <= now) ? row.failures : 0;
    failures += 1;
    const lockedUntil = failures >= MAX_FAILURES ? now + LOCK_MS : 0;
    await t.run(
      `insert into login_attempts (ip, failures, locked_until) values ($1, $2, $3)
       on conflict (ip) do update set failures = excluded.failures, locked_until = excluded.locked_until`,
      [ip, failures >= MAX_FAILURES ? 0 : failures, lockedUntil],
    );
    await t.run("delete from login_attempts where failures = 0 and locked_until <> 0 and locked_until < $1", [now - LOCK_MS]);
  });
}

export async function clearFailures(db: Db, ip: string): Promise<void> {
  await transaction(db, (t) => t.run("delete from login_attempts where ip = $1", [ip]));
}
