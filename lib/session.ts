// Session cookie signing and the access rules. Uses Web Crypto and no database,
// so it runs in middleware as well as in server actions and route handlers.

export const SESSION_COOKIE = "kpi_session";
export const SESSION_DAYS = 30;

export type Role = "owner" | "viewer";

const DEV_PASSWORD = "admin";
const DEV_SECRET = "dev-only-secret-do-not-use-in-production";

export type AuthConfig =
  | { ready: true; admin: string; viewer: string | null; secret: string; usingDefaults: boolean }
  | { ready: false; reason: string };

type Env = Record<string, string | undefined>;

/**
 * In development, falls back to the owner password "admin" and a fixed secret
 * (the login page says so). In production nobody can log in until
 * ADMIN_PASSWORD and SESSION_SECRET are set. Identical owner and viewer
 * passwords switch login off, because the password decides the role.
 */
export function authConfig(env: Env = process.env): AuthConfig {
  const admin = env.ADMIN_PASSWORD || "";
  const viewer = env.VIEWER_PASSWORD || null; // unset = viewer login unavailable
  const secret = env.SESSION_SECRET || "";
  const production = env.NODE_ENV === "production";
  if (production && (!admin || !secret)) {
    return { ready: false, reason: "Login is switched off: ADMIN_PASSWORD and SESSION_SECRET must both be set on the server." };
  }
  const config = { ready: true as const, admin: admin || DEV_PASSWORD, viewer, secret: secret || DEV_SECRET, usingDefaults: !admin || !secret };
  if (config.viewer !== null && config.viewer === config.admin) {
    return { ready: false, reason: "Login is switched off: ADMIN_PASSWORD and VIEWER_PASSWORD are identical. Give the viewer a different password." };
  }
  return config;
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

/** "<role>.<expiry in ms>.<hex HMAC-SHA256 of role.expiry>" */
export async function createSessionToken(role: Role, secret: string, now = Date.now()): Promise<string> {
  const payload = `${role}.${now + SESSION_DAYS * 24 * 60 * 60 * 1000}`;
  const signature = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(payload));
  return `${payload}.${toHex(signature)}`;
}

/** The role a token proves, or null when it is missing, altered or expired. */
export async function verifySessionToken(token: string | undefined, secret: string, now = Date.now()): Promise<Role | null> {
  if (!token) return null;
  const [role, expires, signature, extra] = token.split(".");
  if ((role !== "owner" && role !== "viewer") || !expires || !signature || extra !== undefined || !/^\d+$/.test(expires)) return null;
  const bytes = fromHex(signature);
  if (!bytes) return null;
  const valid = await crypto.subtle.verify("HMAC", await hmacKey(secret), bytes, encoder.encode(`${role}.${expires}`));
  return valid && Number(expires) > now ? role : null;
}

/** The role carried by a request's session cookie, or null. */
export async function sessionRole(cookieValue: string | undefined): Promise<Role | null> {
  const config = authConfig();
  if (!config.ready) return null;
  return verifySessionToken(cookieValue, config.secret);
}

/** The only pages a viewer may open. */
export const VIEWER_PATHS = ["/", "/review"];

export const viewerMayOpen = (pathname: string) => VIEWER_PATHS.includes(pathname.replace(/\/+$/, "") || "/");

/** What middleware does with a request: let it through, or send it somewhere else. */
export function routeDecision(role: Role | null, pathname: string): { redirect: string } | "next" {
  if (pathname === "/login") return role ? { redirect: "/" } : "next";
  if (!role) return { redirect: "/login" };
  if (role === "viewer" && !viewerMayOpen(pathname)) return { redirect: "/" };
  return "next";
}
