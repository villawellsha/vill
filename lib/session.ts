// Session cookie signing. Uses Web Crypto so it runs in middleware as well as
// in server actions and route handlers.

export const SESSION_COOKIE = "hris_session";
export const SESSION_HOURS = 12;

const DEV_PASSWORD = "admin";
const DEV_SECRET = "dev-only-secret-do-not-use-in-production";

export type AuthConfig =
  | { ready: true; password: string; secret: string; usingDefaults: boolean }
  | { ready: false };

/**
 * In development, falls back to the password "admin" and a fixed secret (the
 * app shows a warning banner). In production, both variables must be set.
 */
export function authConfig(): AuthConfig {
  const password = process.env.ADMIN_PASSWORD;
  const secret = process.env.SESSION_SECRET;
  if (password && secret) return { ready: true, password, secret, usingDefaults: false };
  if (process.env.NODE_ENV === "production") return { ready: false };
  return { ready: true, password: password || DEV_PASSWORD, secret: secret || DEV_SECRET, usingDefaults: true };
}

const encoder = new TextEncoder();

async function hmacKey(secret: string) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

const toHex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");

function fromHex(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^([0-9a-f]{2})+$/.test(hex)) return null;
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

/** "<expiry in ms>.<hex signature>" */
export async function createSessionToken(secret: string, now = Date.now()): Promise<string> {
  const expires = String(now + SESSION_HOURS * 60 * 60 * 1000);
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(expires));
  return `${expires}.${toHex(signature)}`;
}

export async function verifySessionToken(token: string | undefined, secret: string, now = Date.now()): Promise<boolean> {
  if (!token) return false;
  const [expires, signature, extra] = token.split(".");
  if (!expires || !signature || extra !== undefined || !/^\d+$/.test(expires)) return false;
  const bytes = fromHex(signature);
  if (!bytes) return false;
  const valid = await crypto.subtle.verify("HMAC", await hmacKey(secret), bytes, encoder.encode(expires));
  return valid && Number(expires) > now;
}

/** True when the request carries a valid, unexpired session cookie. */
export async function hasValidSession(cookieValue: string | undefined): Promise<boolean> {
  const config = authConfig();
  if (!config.ready) return false;
  return verifySessionToken(cookieValue, config.secret);
}
