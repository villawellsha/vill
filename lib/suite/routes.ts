import { safeEqual } from "./crypto";
import { badRequest, manilaIso, serverError, suiteJson, unauthorized } from "./http";
import { handleEvent, parseEnvelope, TEST_EVENT_TYPE, type SuiteHandlers } from "./inbox";
import { launcherUrl, redeemEnterToken, createSessionValue, sessionCookieHeader, type SuiteRole } from "./session";
import type { Suite } from "./suite";
import { SUITE_APPS, type SuiteApp, type SuiteDb } from "./types";

// Ready-made route handlers. They use only Request and Response, so they work
// unchanged on Next 15 and 16. Each app re-exports them from a one-line file
// under app/api/suite/ (see README).

type Handler = (request: Request) => Promise<Response>;

/** GET /api/suite/health (section 4.5): any suite app may ask. */
export function healthRoute(suite: Suite): Handler {
  return async (request) => {
    const guard = await suite.guard(request, { allow: SUITE_APPS });
    if (!guard.ok) return guard.response;
    suite.drainLater();
    return suiteJson(200, { app: suite.app, version: suite.version, time: manilaIso(suite.runtime().now?.() ?? new Date()) });
  };
}

/**
 * POST /api/suite/events. `allow` lists the apps that may send this app
 * events (from the tables in SPEC-07 section 6); `handlers` has one function
 * per event type. The built-in `suite.test` event is accepted from any suite app.
 */
export function eventsRoute(suite: Suite, options: { allow: readonly SuiteApp[]; handlers: SuiteHandlers }): Handler {
  return async (request) => {
    const guard = await suite.guard(request, { allow: SUITE_APPS });
    if (!guard.ok) return guard.response;
    try {
      const envelope = parseEnvelope(guard.json());
      if (!envelope) return badRequest();
      // The signed caller must be the stated source, and on this endpoint's allow-list.
      if (envelope.source !== guard.caller) return unauthorized();
      if (envelope.type !== TEST_EVENT_TYPE && !options.allow.includes(guard.caller)) return unauthorized();
      const result = await handleEvent(await suite.db(), envelope, options.handlers, suite.runtime());
      suite.drainLater();
      return suiteJson(result.status, result.body);
    } catch {
      return serverError();
    }
  };
}

/**
 * GET /api/suite/cron (SUITE-NOTES section 2): `Authorization: Bearer
 * $CRON_SECRET` (what Vercel Cron sends) or a valid suite signature. Delivers
 * what is due. `jobs` adds named extra work chosen with `?job=name` (kpi uses
 * `?job=pull`); a job's result is not returned, only whether it finished.
 */
export function cronRoute(suite: Suite, options: { jobs?: Record<string, () => Promise<unknown>> } = {}): Handler {
  return async (request) => {
    const rt = suite.runtime();
    const header = request.headers.get("authorization") ?? "";
    const bearer = header.startsWith("Bearer ") ? header.slice(7) : "";
    let allowed = false;
    if (rt.config.cronSecret && bearer) allowed = await safeEqual(bearer, rt.config.cronSecret);
    if (!allowed) allowed = (await suite.guard(request, { allow: SUITE_APPS })).ok;
    if (!allowed) return unauthorized();

    const drain = await suite.drain();
    const name = new URL(request.url).searchParams.get("job");
    let job: "none" | "done" | "failed" | "unknown" = "none";
    if (name) {
      const task = options.jobs && Object.prototype.hasOwnProperty.call(options.jobs, name) ? options.jobs[name] : undefined;
      if (!task) job = "unknown";
      else {
        try {
          await task();
          job = "done";
        } catch {
          job = "failed";
          console.error(`suite: cron job ${name.replace(/[^a-z0-9_-]/gi, "").slice(0, 30)} failed.`);
        }
      }
    }
    return suiteJson(job === "failed" ? 500 : 200, { ok: job !== "failed" && !drain.error, sent: drain.sent, deferred: drain.deferred, failed: drain.failed, job });
  };
}

export interface EnterOptions {
  /** Where a person lands after entering. A path on this app. Default "/". */
  home?: string | ((who: { role: SuiteRole; name: string }) => string);
  /** This app's own login page, used when there is no launcher to send the person back to. Default "/login". */
  loginPath?: string;
  /**
   * Return false for a role that has no access to this app (section 5 table):
   * the person goes back to the launcher and no cookie is set.
   */
  allowRole?: (role: SuiteRole) => boolean;
}

function redirect(location: string, cookie?: string): Response {
  const headers = new Headers({ location, "cache-control": "no-store", "referrer-policy": "no-referrer" });
  if (cookie) headers.append("set-cookie", cookie);
  return new Response(null, { status: 303, headers });
}

/**
 * GET /api/suite/enter?t=<token> (SUITE-NOTES section 3). Opened by the
 * browser from a launcher tile; not signed. A good token sets this app's own
 * suite session cookie and goes to the home page. Anything else goes back to
 * the launcher with `?notice=link-expired` (or `no-access`), or to this app's
 * own login when SUITE_URL_KPI is unset.
 */
export function enterRoute(suite: Suite, options: EnterOptions = {}): Handler {
  return async (request) => {
    const rt = suite.runtime();
    const url = new URL(request.url);
    const back = (notice: string) => redirect(launcherUrl(rt, notice) ?? new URL(options.loginPath ?? "/login", url).toString());
    try {
      const who = await redeemEnterToken(await suite.db(), url.searchParams.get("t"), rt);
      if (!who) return back("link-expired");
      if (options.allowRole && !options.allowRole(who.role)) return back("no-access");
      const cookie = sessionCookieHeader(rt, await createSessionValue(rt, who));
      const home = typeof options.home === "function" ? options.home(who) : (options.home ?? "/");
      // Only ever a path on this app.
      const target = home.startsWith("/") && !home.startsWith("//") ? home : "/";
      return redirect(new URL(target, url).toString(), cookie);
    } catch {
      return back("link-expired");
    }
  };
}

export interface SuiteRouteContext {
  request: Request;
  caller: SuiteApp;
  url: URL;
  /** Raw body text ("" for GET). */
  body: string;
  /** Parsed JSON body, or undefined. */
  json: unknown;
  db: SuiteDb;
}

/**
 * For the app's own signed endpoints (packages, staff, kpi, ...). Checks the
 * signature and allow-list, turns the returned value into JSON with
 * `Cache-Control: no-store`, turns a crash into a plain 500, and starts a
 * delivery run after the response. Return a Response (for example
 * `badRequest()`) to answer with something other than 200.
 *
 *   export const GET = suiteRoute(suite, { allow: ["kpi"] }, async ({ db }) => ({ line: await summaryLine(db) }));
 */
export function suiteRoute(suite: Suite, options: { allow: readonly SuiteApp[] }, handler: (context: SuiteRouteContext) => Promise<unknown>): Handler {
  return async (request) => {
    const guard = await suite.guard(request, options);
    if (!guard.ok) return guard.response;
    try {
      const result = await handler({ request, caller: guard.caller, url: guard.url, body: guard.body, json: guard.json(), db: await suite.db() });
      suite.drainLater();
      return result instanceof Response ? result : suiteJson(200, result);
    } catch {
      console.error(`suite: ${guard.url.pathname} failed.`);
      return serverError();
    }
  };
}
