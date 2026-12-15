import { SUITE_APPS, type SuiteApp } from "./types";

// Settings come from environment variables, read on every call (cheap, and a
// serverless host gives no guarantee about module state anyway). Values here
// are secrets: never log this object and never pass it to a client component.

export type SecretProblem = null | "unset" | "too_short" | "same_as_suite_secret";

export interface SuiteConfig {
  /** This app's short name. */
  app: SuiteApp;
  production: boolean;
  /** Null = integration is off: every incoming request is rejected and nothing is sent. */
  secret: string | null;
  secretProblem: SecretProblem;
  /** Null = no suite session or enter token is accepted or created. */
  sessionSecret: string | null;
  sessionProblem: SecretProblem;
  /** Base address of each app, no trailing slash. Null = every link to that app is off. */
  urls: Record<SuiteApp, string | null>;
  /** Vercel deployment-protection bypass value per target, when set. */
  bypass: Record<SuiteApp, string | null>;
  cronSecret: string | null;
}

const MIN_SECRET_LENGTH = 32;

function cleanUrl(value: string | undefined): string | null {
  const text = (value ?? "").trim();
  if (!text) return null;
  try {
    const url = new URL(text);
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
    return url.origin;
  } catch {
    return null;
  }
}

function readSecret(value: string | undefined, production: boolean): { secret: string | null; problem: SecretProblem } {
  const text = value ?? "";
  if (!text) return { secret: null, problem: "unset" };
  // Outside production a short secret is allowed so local set-ups stay easy.
  if (production && text.length < MIN_SECRET_LENGTH) return { secret: null, problem: "too_short" };
  return { secret: text, problem: null };
}

export function readSuiteConfig(app: SuiteApp, env: Record<string, string | undefined> = process.env): SuiteConfig {
  const production = env.NODE_ENV === "production";
  const main = readSecret(env.SUITE_SECRET, production);
  let session = readSecret(env.SUITE_SESSION_SECRET, production);
  // The two secrets must differ (section 1): one signs requests, the other logins.
  if (session.secret && session.secret === (env.SUITE_SECRET ?? "")) session = { secret: null, problem: "same_as_suite_secret" };
  const urls = {} as Record<SuiteApp, string | null>;
  const bypass = {} as Record<SuiteApp, string | null>;
  for (const name of SUITE_APPS) {
    urls[name] = cleanUrl(env[`SUITE_URL_${name.toUpperCase()}`]);
    bypass[name] = (env[`SUITE_BYPASS_${name.toUpperCase()}`] ?? "").trim() || null;
  }
  return {
    app,
    production,
    secret: main.secret,
    secretProblem: main.problem,
    sessionSecret: session.secret,
    sessionProblem: session.problem,
    urls,
    bypass,
    cronSecret: (env.CRON_SECRET ?? "").trim() || null,
  };
}

/** The other apps this one has an address for. */
export function neighbours(config: SuiteConfig): SuiteApp[] {
  return SUITE_APPS.filter((name) => name !== config.app && config.urls[name] !== null);
}

/** Plain words for the status page; null when the secret is usable. */
export function describeSecretProblem(name: string, problem: SecretProblem): string | null {
  if (problem === "unset") return `${name} is not set.`;
  if (problem === "too_short") return `${name} is shorter than ${MIN_SECRET_LENGTH} characters.`;
  if (problem === "same_as_suite_secret") return `${name} must be different from SUITE_SECRET.`;
  return null;
}
