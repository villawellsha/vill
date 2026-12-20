import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { signInBlocked, signInFailed, signInKeys, signInSucceeded } from "@/lib/auth/sign-in-limit";
import { createCast, createTestDb, type Actor, type TestDb } from "../helpers/db";
import { createHrCast, type HrCast } from "../helpers/hr";
import { backdated } from "../helpers/kpi";

/**
 * Build step 24, SPEC §7: the rate limit on sign-in (migration 0029). Every
 * address here is made up for the test.
 */

let db: TestDb;
let cast: HrCast;
const count = async (where = "true") => (await db.sql.query<{ n: number }>(`select count(*)::int as n from rentals.sign_in_attempts where ${where}`))[0].n;

beforeAll(async () => {
  db = await createTestDb();
  cast = await createHrCast(db, await createCast(db));
});
afterAll(() => db.close());

describe("SPEC §7: what is kept", () => {
  it("a hash only: the email address and the network address are not in the keys, and case and spaces do not matter", () => {
    const keys = signInKeys("  Person@Example.Test ", "203.0.113.7, 10.0.0.1");
    expect(keys.email).toMatch(/^[0-9a-f]{64}$/);
    expect(keys.address).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(keys)).not.toMatch(/person|example|203/i);
    expect(signInKeys("person@example.test", "203.0.113.7")).toEqual(keys);
    expect(signInKeys("other@example.test", "203.0.113.7").email).not.toBe(keys.email);
    // The caller is the first entry of the header; with no header there is no address key.
    expect(signInKeys("person@example.test", "198.51.100.9, 203.0.113.7").address).not.toBe(keys.address);
    expect(signInKeys("person@example.test", null).address).toBeNull();
    expect(signInKeys("person@example.test", "").address).toBeNull();
  });

  it("the table refuses anything that is not a hash", async () => {
    await expect(db.sql.query("insert into rentals.sign_in_attempts (kind, key_hash) values ('email', 'person@example.test')")).rejects.toThrow(/sign_in_attempts_hash_check/);
    await expect(db.sql.query("insert into rentals.sign_in_attempts (kind, key_hash) values ('phone', $1)", ["a".repeat(64)])).rejects.toThrow(/sign_in_attempts_kind_check/);
  });
});

describe("SPEC §7: the limit", () => {
  const person = signInKeys("person@example.test", "203.0.113.7");

  it("the tenth wrong password in 15 minutes blocks that email; another email from another address is not affected", async () => {
    for (let tries = 1; tries <= 9; tries += 1) {
      await signInFailed(db.sql, person);
      expect(await signInBlocked(db.sql, person), `after ${tries}`).toBe(false);
    }
    await signInFailed(db.sql, person);
    expect(await signInBlocked(db.sql, person)).toBe(true);
    expect(await signInBlocked(db.sql, signInKeys("person@example.test", "198.51.100.9"))).toBe(true); // the same email from elsewhere
    expect(await signInBlocked(db.sql, signInKeys("other@example.test", "198.51.100.9"))).toBe(false);
    expect(await signInBlocked(db.sql, signInKeys("other@example.test", "203.0.113.7"))).toBe(false); // 10 from this address is under its 30
  });

  it("tries older than 15 minutes no longer count", async () => {
    await backdated(db, () => db.sql.query("update rentals.sign_in_attempts set created_at = now() - interval '16 minutes' where id in (select id from rentals.sign_in_attempts where kind = 'email' limit 1)"));
    expect(await signInBlocked(db.sql, person)).toBe(false);
    await signInFailed(db.sql, person);
    expect(await signInBlocked(db.sql, person)).toBe(true);
  });

  it("a right password starts that email again from zero", async () => {
    await signInSucceeded(db.sql, person);
    expect(await signInBlocked(db.sql, person)).toBe(false);
    expect(await count(`kind = 'email' and key_hash = '${person.email}'`)).toBe(0);
  });

  it("thirty wrong passwords from one network address block that address, whatever email is tried", async () => {
    await db.sql.query("delete from rentals.sign_in_attempts");
    for (let tries = 1; tries <= 29; tries += 1) await signInFailed(db.sql, signInKeys(`guess${tries}@example.test`, "192.0.2.50"));
    expect(await signInBlocked(db.sql, signInKeys("fresh@example.test", "192.0.2.50"))).toBe(false);
    await signInFailed(db.sql, signInKeys("guess30@example.test", "192.0.2.50"));
    expect(await signInBlocked(db.sql, signInKeys("fresh@example.test", "192.0.2.50"))).toBe(true);
    expect(await signInBlocked(db.sql, signInKeys("fresh@example.test", "192.0.2.51"))).toBe(false);
    expect(await signInBlocked(db.sql, signInKeys("fresh@example.test", null))).toBe(false);
  });

  it("rows older than a day are removed the next time a failure is recorded", async () => {
    await backdated(db, () => db.sql.query("update rentals.sign_in_attempts set created_at = now() - interval '25 hours'"));
    await signInFailed(db.sql, person);
    expect(await count()).toBe(2); // this failure: one row for the email, one for the address
  });

  it("works on the privileged connection, as the server uses it", async () => {
    const result = await db.as("app_rentals", async (run) => {
      await run("select rentals.sign_in_failed($1, $2)", [person.email, person.address]);
      return run<{ blocked: boolean }>("select rentals.sign_in_blocked($1, $2) as blocked", [person.email, person.address]);
    });
    expect(result).toEqual([{ blocked: false }]);
  });
});

describe("row policy on sign_in_attempts, per role: nobody but the server's own connection", () => {
  it("a visitor and every role, the admin included, can neither read nor write the table nor run its functions", async () => {
    const actors: [string, Actor][] = [["visitor", "anon"], ...Object.entries(cast).map(([name, actor]) => [name, actor] as [string, Actor])];
    const hash = "a".repeat(64);
    for (const [name, actor] of actors) {
      const tryIt = (text: string, params: unknown[] = []) => db.as(actor, (run) => run(text, params));
      await expect(tryIt("select id from rentals.sign_in_attempts"), name).rejects.toThrow(/permission denied/);
      await expect(tryIt("insert into rentals.sign_in_attempts (kind, key_hash) values ('email', $1)", [hash]), name).rejects.toThrow(/permission denied/);
      await expect(tryIt("update rentals.sign_in_attempts set kind = 'email'"), name).rejects.toThrow(/permission denied/);
      await expect(tryIt("delete from rentals.sign_in_attempts"), name).rejects.toThrow(/permission denied/);
      await expect(tryIt("select rentals.sign_in_blocked($1, null)", [hash]), name).rejects.toThrow(/permission denied/);
      await expect(tryIt("select rentals.sign_in_failed($1, null)", [hash]), name).rejects.toThrow(/permission denied/);
      await expect(tryIt("select rentals.sign_in_succeeded($1)", [hash]), name).rejects.toThrow(/permission denied/);
    }
  });
});
