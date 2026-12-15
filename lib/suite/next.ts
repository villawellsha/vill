import { cookies } from "next/headers";
import { after } from "next/server";
import { sessionCookieOptions, SUITE_SESSION_COOKIE, type SuiteRole, type SuiteSession } from "./session";
import { defineSuite, type Suite, type SuiteSetup } from "./suite";

// The only file in the kit that imports from Next. It is tiny on purpose:
// `after` from next/server and `cookies` from next/headers (awaited), both
// identical on Next 15.5 and 16.5. Do not import this file from middleware;
// middleware uses suite.sessionFromRequest(request), which needs neither.

/** defineSuite with background work scheduled through Next's `after()`. */
export function defineNextSuite(setup: Omit<SuiteSetup, "schedule">): Suite {
  return defineSuite({ ...setup, schedule: (task) => after(task) });
}

/** The suite session of the current request, for server components and server actions. Null when there is none. */
export async function readSuiteSession(suite: Suite): Promise<SuiteSession | null> {
  const store = await cookies();
  return suite.verifySession(store.get(SUITE_SESSION_COOKIE)?.value);
}

/** Sets this app's suite session cookie (the launcher's login action in kpi uses this). */
export async function setSuiteSession(suite: Suite, who: { role: SuiteRole; name: string }): Promise<void> {
  const store = await cookies();
  store.set(SUITE_SESSION_COOKIE, await suite.createSession(who), sessionCookieOptions(suite.runtime()));
}

/** Signs out of the suite session on this app. */
export async function clearSuiteSession(suite: Suite): Promise<void> {
  const store = await cookies();
  store.set(SUITE_SESSION_COOKIE, "", { ...sessionCookieOptions(suite.runtime()), maxAge: 0 });
}
