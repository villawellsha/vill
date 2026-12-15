"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { passwordMatches } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { clearFailures, lockedMinutes, recordFailure } from "@/lib/lockout";
import { authConfig, createSessionToken, hasValidSession, SESSION_COOKIE, SESSION_DAYS } from "@/lib/session";
import { readSuiteConfig } from "@/lib/suite/config";
import { launcherUrl, SUITE_SESSION_COOKIE } from "@/lib/suite/session";
import type { ActionResult } from "@/lib/utils";

const schema = z.object({ password: z.string().min(1, "Enter the password.").max(200) });

async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
}

export async function login(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  const config = authConfig();
  if (!config.ready) {
    return { ok: false, message: `Login is switched off: ${config.missing.join(" and ")} must be set on the server. See .env.example.` };
  }
  const db = await getDb();
  const ip = await clientIp();
  const locked = await lockedMinutes(db, ip);
  if (locked > 0) return { ok: false, message: `Too many wrong attempts. Try again in ${locked} minute${locked === 1 ? "" : "s"}.` };

  const parsed = schema.safeParse({ password: data.get("password") });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0].message };

  if (!passwordMatches(parsed.data.password, config.password)) {
    await recordFailure(db, ip);
    const nowLocked = await lockedMinutes(db, ip);
    return { ok: false, message: nowLocked > 0 ? `Too many wrong attempts. Login is locked for ${nowLocked} minutes.` : "Wrong password." };
  }

  await clearFailures(db, ip);
  (await cookies()).set(SESSION_COOKIE, await createSessionToken(config.secret), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
  redirect("/admin");
}

/** Signs out of both logins on this app: the app's own and the suite session. */
export async function logout(): Promise<void> {
  const store = await cookies();
  const viaSuite = !(await hasValidSession(store.get(SESSION_COOKIE)?.value)) && store.has(SUITE_SESSION_COOKIE);
  store.delete(SESSION_COOKIE);
  store.delete(SUITE_SESSION_COOKIE);
  // Someone who came through the launcher goes back to it; everyone else to this app's own login.
  redirect((viaSuite && launcherUrl({ config: readSuiteConfig("book") })) || "/admin/login");
}
