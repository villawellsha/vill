// Admin session cookie: "<expiry in ms>.<hex HMAC-SHA256 of the expiry>".
// Uses Web Crypto so it runs in middleware as well as in server actions.

export const SESSION_COOKIE = "bl_admin";
export const SESSION_DAYS = 7;
export const SESSION_SECONDS = SESSION_DAYS * 24 * 60 * 60;

export type AuthConfig = { ready: true; password: string; secret: string } | { ready: false; missing: string[] };

/** Both variables must be set. There are no built-in defaults. */
export function authConfig(): AuthConfig {
  const password = process.env.ADMIN_PASSWORD;
  const secret = process.env.SESSION_SECRET;
  if (password && secret) return { ready: true, password, secret };
  return { ready: false, missing: [!password && "ADMIN_PASSWORD", !secret && "SESSION_SECRET"].filter((v): v is string => !!v) };
}

const encoder = new TextEncoder();

async function hmacKey(secret: string) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

const toHex = (buffer: ArrayBuffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");

function fromHex(hex: string): Uint8Array<ArrayBuffer> | null {
  if (!/^([0-9a-f]{2})+$/.test(hex)) return null;
  const out = new Uint8Array(new ArrayBuffer(hex.length / 2));
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export async function createSessionToken(secret: string, now = Date.now()): Promise<string> {
  const expires = String(now + SESSION_SECONDS * 1000);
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
