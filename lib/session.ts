// Session cookie signing. Uses Web Crypto so it runs in middleware as well as
// in server actions and route handlers. The cookie holds the role, the typed
// name and an expiry, signed with HMAC-SHA256.
import type { Actor, Role } from "./types";

export const SESSION_COOKIE = "stock_session";
export const SESSION_HOURS = 12;
export const NAME_MAX = 40;

const DEV_OWNER = "owner";
const DEV_STAFF = "staff";
const DEV_SECRET = "dev-only-secret-do-not-use-in-production";

export type AuthConfig =
  | { ready: true; ownerPassword: string; staffPassword: string | null; secret: string; usingDefaults: boolean }
  | { ready: false; reason: "missing" | "identical" };

/**
 * Production: OWNER_PASSWORD and SESSION_SECRET must be set, or nobody can log
 * in. Development only: falls back to owner / staff and a fixed secret (the
 * app shows a warning banner). Identical passwords refuse login entirely.
 */
export function authConfig(): AuthConfig {
  const production = process.env.NODE_ENV === "production";
  let owner = process.env.OWNER_PASSWORD || "";
  let staff: string | null = process.env.STAFF_PASSWORD || null;
  let secret = process.env.SESSION_SECRET || "";
  let usingDefaults = false;
  if (production) {
    if (!owner || !secret) return { ready: false, reason: "missing" };
  } else {
    if (!owner) (owner = DEV_OWNER), (usingDefaults = true);
    if (!staff) (staff = DEV_STAFF), (usingDefaults = true);
    if (!secret) (secret = DEV_SECRET), (usingDefaults = true);
  }
  if (staff !== null && staff === owner) return { ready: false, reason: "identical" };
  return { ready: true, ownerPassword: owner, staffPassword: staff, secret, usingDefaults };
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

async function hmacKey(secret: string) {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) return null;
  try {
    const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    const out = new Uint8Array(new ArrayBuffer(binary.length));
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

/** "<base64url JSON {r, n, e}>.<base64url HMAC>" */
export async function createSessionToken(actor: Actor, secret: string, now = Date.now()): Promise<string> {
  const payload = toBase64Url(encoder.encode(JSON.stringify({ r: actor.role, n: actor.name, e: now + SESSION_HOURS * 60 * 60 * 1000 })));
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(payload));
  return `${payload}.${toBase64Url(new Uint8Array(signature))}`;
}

export async function verifySessionToken(token: string | undefined, secret: string, now = Date.now()): Promise<Actor | null> {
  if (!token) return null;
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;
  const signatureBytes = fromBase64Url(signature);
  const payloadBytes = fromBase64Url(payload);
  if (!signatureBytes || !payloadBytes) return null;
  const valid = await crypto.subtle.verify("HMAC", await hmacKey(secret), signatureBytes, encoder.encode(payload));
  if (!valid) return null;
  try {
    const data = JSON.parse(decoder.decode(payloadBytes)) as { r?: unknown; n?: unknown; e?: unknown };
    if ((data.r !== "owner" && data.r !== "staff") || typeof data.n !== "string" || typeof data.e !== "number") return null;
    const name = data.n.trim();
    if (!name || name.length > NAME_MAX || data.e <= now) return null;
    return { role: data.r as Role, name };
  } catch {
    return null;
  }
}

/** The signed-in role and name, or null. */
export async function readSession(cookieValue: string | undefined): Promise<Actor | null> {
  const config = authConfig();
  if (!config.ready) return null;
  return verifySessionToken(cookieValue, config.secret);
}

/** Pages a staff session may open. Everything else sends staff to /use. */
export function staffMayOpen(pathname: string): boolean {
  return /^\/(use|receive|count|movements)(\/|$)/.test(pathname) || pathname === "/items" || /^\/items\/\d+$/.test(pathname);
}
