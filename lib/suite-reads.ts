// What the booking system reads from its neighbours (SPEC-07 sections 6.2 and
// 6.5). Every function here returns a plain result and never throws: a
// neighbour being down must never fail a page. The kit keeps the last good
// answer in a table and hands it back, marked stale, when nobody answers.
import type { Suite } from "./suite/suite";

type Reader = Pick<Suite, "read" | "runtime">;

const linked = (suite: Reader, app: "stock" | "hr") => {
  const config = suite.runtime().config;
  return config.urls[app] !== null && config.secret !== null;
};

/** "₱1,284.50" from integer centavos (inventory values are the one place the suite uses centavos). */
export function pesoCentavos(centavos: number): string {
  const sign = centavos < 0 ? "−" : "";
  const abs = Math.abs(Math.round(centavos));
  return `${sign}₱${Math.floor(abs / 100).toLocaleString("en-US")}.${String(abs % 100).padStart(2, "0")}`;
}

// ── Supplies used on a booking (from the stockroom) ───────────────────────

export type SuppliesUsed =
  /** SUITE_URL_STOCK is unset: show nothing at all. */
  | { state: "off" }
  /** The stockroom did not answer and nothing is remembered: a calm amber note. */
  | { state: "down" }
  /** The stockroom answered and has no use recorded against this booking. */
  | { state: "none"; asOf: string; stale: boolean }
  | { state: "ok"; centavos: number; movements: number; url: string | null; asOf: string; stale: boolean };

type CostsAnswer = { costs: { code: string; value_centavos: number; movements: number; url?: string }[] };

function isCostsAnswer(value: unknown): value is CostsAnswer {
  if (!value || typeof value !== "object" || !Array.isArray((value as CostsAnswer).costs)) return false;
  return (value as CostsAnswer).costs.every(
    (c) => c && typeof c === "object" && typeof c.code === "string" && Number.isFinite(c.value_centavos) && typeof c.value_centavos === "number" && Number.isInteger(c.movements ?? 0),
  );
}

/** Only the booking code is sent. Nothing about the guest. */
export async function readSuppliesUsed(suite: Reader, code: string): Promise<SuppliesUsed> {
  if (!linked(suite, "stock")) return { state: "off" };
  const answer = await suite.read<CostsAnswer>("stock", `/api/suite/bookings/costs?codes=${encodeURIComponent(code)}`, { validate: isCostsAnswer });
  if (!answer.data || !answer.asOf) return { state: "down" };
  const row = answer.data.costs.find((c) => c.code === code);
  if (!row) return { state: "none", asOf: answer.asOf, stale: answer.stale };
  // Link only to the stockroom itself, whatever the answer says.
  const base = suite.runtime().config.urls.stock as string;
  const url = typeof row.url === "string" && (row.url === base || row.url.startsWith(base + "/")) ? row.url : null;
  return { state: "ok", centavos: row.value_centavos, movements: row.movements ?? 0, url, asOf: answer.asOf, stale: answer.stale };
}

// ── Who is on leave (from HR) ─────────────────────────────────────────────

export type OnLeave = { state: "off" } | { state: "down" } | { state: "ok"; names: string[]; asOf: string; stale: boolean };

type OnLeaveAnswer = { on_leave: { display_name: string }[] };

function isOnLeaveAnswer(value: unknown): value is OnLeaveAnswer {
  if (!value || typeof value !== "object" || !Array.isArray((value as OnLeaveAnswer).on_leave)) return false;
  return (value as OnLeaveAnswer).on_leave.every((p) => p && typeof p === "object" && typeof p.display_name === "string");
}

export async function readOnLeave(suite: Reader, date: string): Promise<OnLeave> {
  if (!linked(suite, "hr")) return { state: "off" };
  const answer = await suite.read<OnLeaveAnswer>("hr", `/api/suite/on-leave?date=${encodeURIComponent(date)}`, { validate: isOnLeaveAnswer });
  if (!answer.data || !answer.asOf) return { state: "down" };
  return { state: "ok", names: answer.data.on_leave.map((p) => p.display_name.slice(0, 80)), asOf: answer.asOf, stale: answer.stale };
}

// ── The staff list for name pickers (from HR) ─────────────────────────────

type StaffAnswer = { staff: { display_name: string }[] };

function isStaffAnswer(value: unknown): value is StaffAnswer {
  if (!value || typeof value !== "object" || !Array.isArray((value as StaffAnswer).staff)) return false;
  return (value as StaffAnswer).staff.every((p) => p && typeof p === "object" && typeof p.display_name === "string");
}

const STAFF_MAX_AGE_MS = 60 * 60 * 1000;

/**
 * Display names of current employees, A to Z, remembered for one hour. Empty
 * when HR is switched off or has never answered: the form then takes free text.
 * Only display names are kept from the answer.
 */
export async function readStaffNames(suite: Reader): Promise<string[]> {
  if (!linked(suite, "hr")) return [];
  const answer = await suite.read<StaffAnswer>("hr", "/api/suite/staff", { maxAgeMs: STAFF_MAX_AGE_MS, validate: isStaffAnswer });
  if (!answer.data) return [];
  const names = answer.data.staff.map((p) => p.display_name.trim().slice(0, 80)).filter(Boolean);
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}
