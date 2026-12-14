import { createHash, createHmac, timingSafeEqual } from "node:crypto";

// Admin session: one shared password (env ADMIN_PASSWORD) and an HMAC-signed
// cookie (env SESSION_SECRET). Pure crypto here; cookie handling is in
// lib/auth-server.ts.

export const SESSION_COOKIE = "vw_admin";
export const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours
export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_MS = 15 * 60_000;

// Development only: lets `npm run dev` work with zero setup.
export const DEV_PASSWORD = "villa-admin";
const DEV_SECRET = "dev-only-session-secret-change-me";

const isProd = () => process.env.NODE_ENV === "production";

/** null means "not configured": in production nobody can log in until it is set. */
export function adminPassword(): string | null {
  return process.env.ADMIN_PASSWORD || (isProd() ? null : DEV_PASSWORD);
}
function sessionSecret(): string | null {
  return process.env.SESSION_SECRET || (isProd() ? null : DEV_SECRET);
}
export function authConfigured(): boolean {
  return Boolean(adminPassword() && sessionSecret());
}
export function usingDevPassword(): boolean {
  return !isProd() && !process.env.ADMIN_PASSWORD;
}

function safeEqual(a: string, b: string): boolean {
  // Hash first so both buffers have the same length whatever the input.
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function checkPassword(input: string): boolean {
  const expected = adminPassword();
  if (!expected || !sessionSecret()) return false;
  return safeEqual(input, expected);
}

function sign(payload: string, secret: string): string {
  return createHmac("sha256", secret).update(payload).digest("base64url");
}

/** Token format: "<expiry epoch seconds>.<hmac>" */
export function createSessionToken(nowMs: number = Date.now()): string {
  const secret = sessionSecret();
  if (!secret) throw new Error("SESSION_SECRET is not set.");
  const payload = String(Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS);
  return `${payload}.${sign(payload, secret)}`;
}

export function verifySessionToken(token: string | undefined | null, nowMs: number = Date.now()): boolean {
  const secret = sessionSecret();
  if (!secret || !token) return false;
  const dot = token.indexOf(".");
  if (dot < 1) return false;
  const payload = token.slice(0, dot);
  const mac = token.slice(dot + 1);
  if (!/^\d+$/.test(payload)) return false;
  if (!safeEqual(mac, sign(payload, secret))) return false;
  return Number(payload) * 1000 > nowMs;
}
