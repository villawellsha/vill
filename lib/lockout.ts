import { get, run, transaction, type Db } from "./db-core";

// Login lockout: five failures from one IP locks login for 15 minutes.
// Kept in a table, not in memory: a serverless host runs several copies of the app.
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60 * 1000;
type Attempt = { failures: number; locked_until: number | string | bigint };

const read = (db: Db, ip: string) => get<Attempt>(db, "SELECT failures, locked_until FROM login_attempts WHERE ip = $1", ip);

/** Minutes left on a lock, or 0 when login is allowed. */
export async function lockedMinutes(db: Db, ip: string, now = Date.now()): Promise<number> {
  const entry = await read(db, ip);
  const lockedUntil = Number(entry?.locked_until ?? 0);
  if (lockedUntil <= now) return 0;
  return Math.ceil((lockedUntil - now) / 60000);
}

export async function recordFailure(db: Db, ip: string, now = Date.now()): Promise<void> {
  await transaction(db, async (db) => {
    const entry = await read(db, ip);
    const lockedUntil = Number(entry?.locked_until ?? 0);
    // A lock that has run out starts the count again.
    const current = entry && lockedUntil > now ? { failures: entry.failures, lockedUntil } : { failures: entry && lockedUntil === 0 ? entry.failures : 0, lockedUntil: 0 };
    current.failures += 1;
    if (current.failures >= MAX_FAILURES) {
      current.lockedUntil = now + LOCK_MS;
      current.failures = 0;
    }
    await run(
      db,
      "INSERT INTO login_attempts (ip, failures, locked_until) VALUES ($1, $2, $3) ON CONFLICT (ip) DO UPDATE SET failures = excluded.failures, locked_until = excluded.locked_until",
      ip, current.failures, current.lockedUntil,
    );
  });
}

export async function clearFailures(db: Db, ip: string): Promise<void> {
  await transaction(db, async (db) => {
    await run(db, "DELETE FROM login_attempts WHERE ip = $1", ip);
  });
}
