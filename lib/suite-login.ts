import { passwordMatches } from "./auth";
import type { Db } from "./db-core";
import { clearFailures, lockedMinutes, recordFailure } from "./lockout";
import { describeSecretProblem, readSuiteConfig } from "./suite/config";
import { SUITE_ROLES, type SuiteRole } from "./suite/session";

// The launcher's login (SPEC-07 section 5): a name and one password. The
// password decides the role. There are no personal accounts.

type Env = Record<string, string | undefined>;

export type SuiteLoginConfig = { ready: true; passwords: Record<SuiteRole, string> } | { ready: false; reason: string };

const VARIABLE: Record<SuiteRole, string> = { owner: "SUITE_OWNER_PASSWORD", manager: "SUITE_MANAGER_PASSWORD", staff: "SUITE_STAFF_PASSWORD" };
const OFF = "Suite login is switched off: ";

const list = (names: string[]) => (names.length <= 1 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

/**
 * All three passwords must be set and must differ, because the password is
 * what decides the role; otherwise nobody can sign in here and the page says why.
 */
export function suiteLoginConfig(env: Env = process.env): SuiteLoginConfig {
  const config = readSuiteConfig("kpi", env);
  const secret = describeSecretProblem("SUITE_SESSION_SECRET", config.sessionProblem);
  if (secret) return { ready: false, reason: `${OFF}${secret}` };
  const passwords = { owner: env.SUITE_OWNER_PASSWORD ?? "", manager: env.SUITE_MANAGER_PASSWORD ?? "", staff: env.SUITE_STAFF_PASSWORD ?? "" };
  const missing = SUITE_ROLES.filter((role) => !passwords[role]).map((role) => VARIABLE[role]);
  if (missing.length > 0) return { ready: false, reason: `${OFF}${list(missing)} ${missing.length === 1 ? "is" : "are"} not set.` };
  if (new Set(Object.values(passwords)).size !== SUITE_ROLES.length) {
    return { ready: false, reason: `${OFF}${list(Object.values(VARIABLE))} must all be different.` };
  }
  return { ready: true, passwords };
}

/** Timing-safe, and all three comparisons always run. */
export function suiteRoleForPassword(given: string, config: Extract<SuiteLoginConfig, { ready: true }>): SuiteRole | null {
  const owner = passwordMatches(given, config.passwords.owner);
  const manager = passwordMatches(given, config.passwords.manager);
  const staff = passwordMatches(given, config.passwords.staff);
  if (!given) return null;
  return owner ? "owner" : manager ? "manager" : staff ? "staff" : null;
}

export const NAME_MAX = 80;

/** A name as it will be shown in the other apps: one line, trimmed, at most 80 characters. */
export function cleanLoginName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // Control characters (line breaks, tabs) become spaces: a name is one line.
  const name = raw.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
  return name && name.length <= NAME_MAX ? name : null;
}

export type SuiteLoginResult = { ok: true; role: SuiteRole; name: string } | { ok: false; message: string };

/**
 * One sign-in attempt. Five wrong passwords from one IP lock that IP for 15
 * minutes (the same table as the app's own login, so the two share a count).
 */
export async function attemptSuiteLogin(db: Db, input: { ip: string; name: unknown; password: unknown }, env: Env = process.env, now: Date = new Date()): Promise<SuiteLoginResult> {
  const config = suiteLoginConfig(env);
  if (!config.ready) return { ok: false, message: config.reason };

  const locked = await lockedMinutes(db, input.ip, now);
  if (locked > 0) return { ok: false, message: `Too many wrong attempts. Try again in ${locked} minute${locked === 1 ? "" : "s"}.` };

  const name = cleanLoginName(input.name);
  if (!name) return { ok: false, message: "Choose your name, or pick Other and type it (80 characters at most)." };
  const password = typeof input.password === "string" ? input.password : "";
  if (!password || password.length > 200) return { ok: false, message: "Enter the password." };

  const role = suiteRoleForPassword(password, config);
  if (!role) {
    await recordFailure(db, input.ip, now);
    const nowLocked = await lockedMinutes(db, input.ip, now);
    return { ok: false, message: nowLocked > 0 ? `Too many wrong attempts. Login is locked for ${nowLocked} minutes.` : "Wrong password." };
  }
  await clearFailures(db, input.ip);
  return { ok: true, role, name };
}
