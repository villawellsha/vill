import { createHash } from "node:crypto";
import type { Sql } from "@/lib/db/sql";

/**
 * SPEC §7: the rate limit on sign-in. After 10 wrong passwords for one email
 * address in 15 minutes, or 30 from one network address, the form stops
 * asking the sign-in provider (migration 0029_hardening.sql).
 *
 * The database is given hashes only: never the email address, the password
 * or the network address. It runs on the privileged connection, so nobody
 * can reach the counts from a browser.
 */
export const SIGN_IN_BLOCKED_MESSAGE = "Too many wrong tries. Wait 15 minutes, then try again, or reset your password.";

export type SignInKeys = { email: string; address: string | null };

const hash = (kind: string, value: string) => createHash("sha256").update(`${kind}:${value}`).digest("hex");

/** `forwardedFor` is the X-Forwarded-For header: the caller is its first entry. */
export function signInKeys(email: string, forwardedFor: string | null | undefined): SignInKeys {
  const address = (forwardedFor ?? "").split(",")[0].trim().toLowerCase();
  return { email: hash("email", email.trim().toLowerCase()), address: address === "" || address.length > 64 ? null : hash("address", address) };
}

export async function signInBlocked(sql: Sql, keys: SignInKeys): Promise<boolean> {
  const [row] = await sql.query<{ blocked: boolean }>("select rentals.sign_in_blocked($1, $2) as blocked", [keys.email, keys.address]);
  return row?.blocked === true;
}

export async function signInFailed(sql: Sql, keys: SignInKeys): Promise<void> {
  await sql.query("select rentals.sign_in_failed($1, $2)", [keys.email, keys.address]);
}

export async function signInSucceeded(sql: Sql, keys: SignInKeys): Promise<void> {
  await sql.query("select rentals.sign_in_succeeded($1)", [keys.email]);
}
