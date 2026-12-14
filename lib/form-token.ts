import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// A signed "this form was rendered at time T" token. The server uses it to
// drop submissions that arrive faster than a human could type (bots), without
// trusting a timestamp the client could simply make up.

type Global = typeof globalThis & { __vwFormSecret?: string };
function secret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const g = globalThis as Global;
  return (g.__vwFormSecret ??= randomBytes(32).toString("hex"));
}

const mac = (payload: string) => createHmac("sha256", secret()).update(`form:${payload}`).digest("base64url");

export const MIN_FILL_MS = 3000;
const MAX_AGE_MS = 24 * 3600_000;

export function issueFormToken(nowMs: number = Date.now()): string {
  const payload = String(nowMs);
  return `${payload}.${mac(payload)}`;
}

/** How long ago the form was rendered, or null when the token is missing, forged or stale. */
export function formAgeMs(token: unknown, nowMs: number = Date.now()): number | null {
  if (typeof token !== "string") return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig || !/^\d+$/.test(payload)) return null;
  const expected = Buffer.from(mac(payload));
  const given = Buffer.from(sig);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const age = nowMs - Number(payload);
  return age >= 0 && age <= MAX_AGE_MS ? age : null;
}

/** True when the submission looks human: valid token, and at least 3 seconds on the form. */
export function passedTimeCheck(token: unknown, nowMs: number = Date.now()): boolean {
  const age = formAgeMs(token, nowMs);
  return age !== null && age >= MIN_FILL_MS;
}
