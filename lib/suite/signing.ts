import { hmacHex, hmacVerifyHex } from "./crypto";
import { clockOf, isSuiteApp, type SuiteApp, type SuiteRuntime } from "./types";

// SPEC-07 section 4.1.
//   X-Suite-App:        the caller's short name
//   X-Suite-Timestamp:  Unix seconds
//   X-Suite-Signature:  hex HMAC-SHA256 of timestamp + "\n" + METHOD + "\n" + path-with-query + "\n" + raw body

export const HEADER_APP = "X-Suite-App";
export const HEADER_TIMESTAMP = "X-Suite-Timestamp";
export const HEADER_SIGNATURE = "X-Suite-Signature";

/** A request may be at most this far from the receiver's clock, either way. */
export const SIGNATURE_WINDOW_SECONDS = 5 * 60;

export interface SignedParts {
  method: string;
  /** Path with query string, exactly as it appears in the URL: "/api/suite/kpi?week=2026-12-07". */
  path: string;
  /** Raw body text; "" for GET. */
  body: string;
}

function signingText(timestamp: string, parts: SignedParts): string {
  return `${timestamp}\n${parts.method.toUpperCase()}\n${parts.path}\n${parts.body}`;
}

/** The three headers for an outbound request. Throws when SUITE_SECRET is unusable: callers check first. */
export async function signedHeaders(rt: SuiteRuntime, parts: SignedParts): Promise<Record<string, string>> {
  if (!rt.config.secret) throw new Error("SUITE_SECRET is not set: no suite request can be signed.");
  const timestamp = String(Math.floor(clockOf(rt).getTime() / 1000));
  return {
    [HEADER_APP]: rt.config.app,
    [HEADER_TIMESTAMP]: timestamp,
    [HEADER_SIGNATURE]: await hmacHex(rt.config.secret, signingText(timestamp, parts)),
  };
}

export type VerifyFailure = "disabled" | "missing" | "unknown_app" | "not_allowed" | "stale" | "bad_signature";
export type VerifyResult = { ok: true; caller: SuiteApp } | { ok: false; why: VerifyFailure };

export interface PresentedHeaders {
  app: string | null;
  timestamp: string | null;
  signature: string | null;
}

/**
 * Checks a request against section 4.1. `allow` is the endpoint's allow-list.
 * The failure reason is for tests and the caller's own logic; it is never sent
 * to the other side (every failure is the same 401).
 */
export async function verifySignature(rt: SuiteRuntime, presented: PresentedHeaders, parts: SignedParts, allow: readonly SuiteApp[]): Promise<VerifyResult> {
  const secret = rt.config.secret;
  if (!secret) return { ok: false, why: "disabled" };
  const { app, timestamp, signature } = presented;
  if (!app || !timestamp || !signature) return { ok: false, why: "missing" };
  if (!isSuiteApp(app)) return { ok: false, why: "unknown_app" };
  if (!/^\d{1,12}$/.test(timestamp)) return { ok: false, why: "stale" };
  // Check the signature before the allow-list and the clock, so an unsigned
  // caller learns nothing about either.
  if (!(await hmacVerifyHex(secret, signingText(timestamp, parts), signature.toLowerCase()))) return { ok: false, why: "bad_signature" };
  const age = Math.abs(clockOf(rt).getTime() / 1000 - Number(timestamp));
  if (age > SIGNATURE_WINDOW_SECONDS) return { ok: false, why: "stale" };
  if (!allow.includes(app)) return { ok: false, why: "not_allowed" };
  return { ok: true, caller: app };
}
