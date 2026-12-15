import { base64UrlDecode, base64UrlEncode, hmacHex, hmacVerifyHex } from "./crypto";
import { clockOf, isSuiteApp, type SuiteApp, type SuiteDb, type SuiteRuntime } from "./types";

// SPEC-07 section 5 as changed by SUITE-NOTES section 3: no shared cookie.
// The launcher hands the person over with a 60-second single-use token; each
// app then sets its own suite session cookie. Both have the same format:
//
//   base64url(JSON) + "." + hex HMAC-SHA256(SUITE_SESSION_SECRET, base64url part)
//
// Everything here is Web Crypto and plain Request objects, so it runs in
// middleware as well as in route handlers and server actions.

export const SUITE_ROLES = ["owner", "manager", "staff"] as const;
export type SuiteRole = (typeof SUITE_ROLES)[number];

export interface SuiteSession {
  role: SuiteRole;
  name: string;
  /** Unix seconds. */
  exp: number;
}

export const SUITE_SESSION_COOKIE = "suite_session";
export const SESSION_SECONDS = 12 * 60 * 60;
export const ENTER_TOKEN_SECONDS = 60;
const MAX_NAME_LENGTH = 80;
/** A little slack for clocks that differ between the launcher and the app. */
const CLOCK_SLACK_SECONDS = 5;

function isRole(value: unknown): value is SuiteRole {
  return typeof value === "string" && (SUITE_ROLES as readonly string[]).includes(value);
}

function cleanName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim();
  return name && name.length <= MAX_NAME_LENGTH ? name : null;
}

async function seal(secret: string, payload: Record<string, unknown>): Promise<string> {
  const body = base64UrlEncode(JSON.stringify(payload));
  return `${body}.${await hmacHex(secret, body)}`;
}

/** The payload when the signature is right; null otherwise. Checks the signature before parsing anything. */
async function open(secret: string | null, value: unknown): Promise<Record<string, unknown> | null> {
  if (!secret || typeof value !== "string" || value.length > 2000) return null;
  const parts = value.split(".");
  if (parts.length !== 2) return null;
  const [body, signature] = parts;
  if (!body || !(await hmacVerifyHex(secret, body, signature))) return null;
  const json = base64UrlDecode(body);
  if (json === null) return null;
  try {
    const payload: unknown = JSON.parse(json);
    return payload && typeof payload === "object" && !Array.isArray(payload) ? (payload as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function nowSeconds(rt: SuiteRuntime): number {
  return Math.floor(clockOf(rt).getTime() / 1000);
}

/** Role, name and a sane expiry, or null. `maxLife` is the longest life this kind of value may claim. */
function readClaims(payload: Record<string, unknown>, kind: "s" | "e", now: number, maxLife: number): SuiteSession | null {
  if (payload.k !== kind) return null;
  if (!isRole(payload.role)) return null;
  const name = cleanName(payload.name);
  if (!name) return null;
  const exp = payload.exp;
  if (typeof exp !== "number" || !Number.isInteger(exp)) return null;
  if (exp <= now || exp - now > maxLife + CLOCK_SLACK_SECONDS) return null;
  return { role: payload.role, name, exp };
}

/** The value of the suite session cookie: 12 hours from now. Throws when SUITE_SESSION_SECRET is unusable. */
export async function createSessionValue(rt: SuiteRuntime, who: { role: SuiteRole; name: string }): Promise<string> {
  const secret = rt.config.sessionSecret;
  if (!secret) throw new Error("SUITE_SESSION_SECRET is not set (or equals SUITE_SECRET): no suite session can be created.");
  const name = cleanName(who.name);
  if (!isRole(who.role) || !name) throw new Error("A suite session needs a role of owner, manager or staff and a name.");
  return seal(secret, { k: "s", role: who.role, name, exp: nowSeconds(rt) + SESSION_SECONDS });
}

/** The session, or null for anything wrong: bad signature, expired, unknown role, wrong kind, no secret. */
export async function verifySessionValue(rt: SuiteRuntime, value: string | null | undefined): Promise<SuiteSession | null> {
  try {
    const payload = await open(rt.config.sessionSecret, value);
    return payload ? readClaims(payload, "s", nowSeconds(rt), SESSION_SECONDS) : null;
  } catch {
    return null;
  }
}

/** Reads one cookie from a Cookie header. */
export function readCookie(header: string | null | undefined, name: string): string | null {
  if (!header) return null;
  for (const part of header.split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

/** The suite session carried by a request, or null. Works with Request and NextRequest, in middleware too. */
export function sessionFromRequest(request: Request, rt: SuiteRuntime): Promise<SuiteSession | null> {
  return verifySessionValue(rt, readCookie(request.headers.get("cookie"), SUITE_SESSION_COOKIE));
}

/** Attributes for the session cookie; the same object works with Next's `cookies().set(name, value, options)`. */
export function sessionCookieOptions(rt: SuiteRuntime) {
  return { httpOnly: true, sameSite: "lax" as const, secure: rt.config.production, path: "/", maxAge: SESSION_SECONDS };
}

/** A complete Set-Cookie header value. An empty `value` clears the cookie. */
export function sessionCookieHeader(rt: SuiteRuntime, value: string): string {
  const attributes = [`${SUITE_SESSION_COOKIE}=${value}`, "Path=/", "HttpOnly", "SameSite=Lax", `Max-Age=${value ? SESSION_SECONDS : 0}`];
  if (rt.config.production) attributes.push("Secure");
  return attributes.join("; ");
}

/**
 * Made by the launcher for one tile: lets one person into one app, once, within
 * 60 seconds. Put it in `{app}/api/suite/enter?t=<token>` (see enterUrl).
 */
export async function createEnterToken(rt: SuiteRuntime, who: { role: SuiteRole; name: string; target: SuiteApp }): Promise<string> {
  const secret = rt.config.sessionSecret;
  if (!secret) throw new Error("SUITE_SESSION_SECRET is not set (or equals SUITE_SECRET): no enter token can be created.");
  const name = cleanName(who.name);
  if (!isRole(who.role) || !name || !isSuiteApp(who.target)) throw new Error("An enter token needs a role, a name and a target app.");
  return seal(secret, { k: "e", role: who.role, name, exp: nowSeconds(rt) + ENTER_TOKEN_SECONDS, nonce: crypto.randomUUID(), aud: who.target });
}

/** The link for a launcher tile, or null when that app has no address. */
export async function enterUrl(rt: SuiteRuntime, who: { role: SuiteRole; name: string; target: SuiteApp }): Promise<string | null> {
  const base = rt.config.urls[who.target];
  if (!base) return null;
  return `${base}/api/suite/enter?t=${encodeURIComponent(await createEnterToken(rt, who))}`;
}

/**
 * Checks an enter token and uses it up. Returns who is entering, or null for
 * anything wrong (bad signature, expired, unknown role, made for another app,
 * already used). The nonce goes into suite_nonces with a primary key, so of two
 * requests carrying the same token exactly one succeeds, on any number of servers.
 */
export async function redeemEnterToken(db: SuiteDb, token: string | null | undefined, rt: SuiteRuntime): Promise<{ role: SuiteRole; name: string } | null> {
  try {
    const payload = await open(rt.config.sessionSecret, token);
    if (!payload) return null;
    const now = nowSeconds(rt);
    const claims = readClaims(payload, "e", now, ENTER_TOKEN_SECONDS);
    if (!claims) return null;
    if (payload.aud !== rt.config.app) return null;
    const nonce = payload.nonce;
    if (typeof nonce !== "string" || nonce.length < 16 || nonce.length > 64) return null;
    // Used nonces of tokens that have long expired no longer matter.
    await db.run("delete from suite_nonces where expires_at < $1", [new Date((now - 600) * 1000).toISOString()]);
    const used = await db.run("insert into suite_nonces (nonce, expires_at) values ($1, $2) on conflict (nonce) do nothing", [nonce, new Date(claims.exp * 1000).toISOString()]);
    return used.rowCount === 1 ? { role: claims.role, name: claims.name } : null;
  } catch {
    return null;
  }
}

/** Where to send someone who may not be here: the launcher, or null when SUITE_URL_KPI is unset. */
export function launcherUrl(rt: SuiteRuntime, notice?: string): string | null {
  const base = rt.config.urls.kpi;
  if (!base) return null;
  return `${base}/suite${notice ? `?notice=${encodeURIComponent(notice)}` : ""}`;
}
