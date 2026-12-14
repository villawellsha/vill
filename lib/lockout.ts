import { writeTx, type Db } from "./db-core";

// Login lockout: five failures from one IP locks login for 15 minutes. Kept in
// the database because a serverless host runs several copies of the app.
export const MAX_FAILURES = 5;
export const LOCK_MINUTES = 15;

/** Minutes left on a lock, or 0 when login is allowed. */
export async function lockedMinutes(db: Db, ip: string, now: Date = new Date()): Promise<number> {
  const row = await db.get<{ seconds: number | null }>(
    "select extract(epoch from (locked_until - $2::timestamptz))::float8 as seconds from login_attempts where ip = $1",
    [ip, now.toISOString()],
  );
  const seconds = row?.seconds ?? 0;
  return seconds > 0 ? Math.ceil(seconds / 60) : 0;
}

export async function recordFailure(db: Db, ip: string, now: Date = new Date()): Promise<void> {
  await writeTx(db, async (t) => {
    const at = now.toISOString();
    const row = await t.get<{ failures: number; expired: boolean }>(
      "select failures, coalesce(locked_until <= $2::timestamptz, false) as expired from login_attempts where ip = $1",
      [ip, at],
    );
    // A lock that has run out starts the count again.
    const failures = (row && !row.expired ? row.failures : 0) + 1;
    const lock = failures >= MAX_FAILURES;
    await t.run(
      `insert into login_attempts (ip, failures, locked_until)
       values ($1, $2, case when $3::boolean then $4::timestamptz + make_interval(mins => $5::int) else null end)
       on conflict (ip) do update set failures = excluded.failures, locked_until = excluded.locked_until`,
      [ip, lock ? 0 : failures, lock, at, LOCK_MINUTES],
    );
  });
}

export async function clearFailures(db: Db, ip: string): Promise<void> {
  await writeTx(db, (t) => t.run("delete from login_attempts where ip = $1", [ip]));
}
