"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { passwordMatches } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { clearFailures, lockedMinutes, recordFailure } from "@/lib/lockout";
import { authConfig, createSessionToken, NAME_MAX, SESSION_COOKIE, SESSION_HOURS } from "@/lib/session";
import type { Role } from "@/lib/types";
import { clearSuiteSession } from "@/lib/suite/next";
import { SUITE_SESSION_COOKIE } from "@/lib/suite/session";
import { suite } from "@/lib/suite-app";
import type { ActionResult } from "@/lib/utils";

/** The value of the name picker's "Other" choice (SPEC-07 section 5). */
const OTHER = "__other__";

const schema = z.object({
  name: z.string().trim().min(1, "Type your name.").max(NAME_MAX, `Name: ${NAME_MAX} characters at most.`),
  password: z.string().min(1, "Enter the password.").max(200),
});

async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown").slice(0, 80);
}

export async function login(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  const config = authConfig();
  if (!config.ready) {
    return {
      ok: false,
      message:
        config.reason === "identical"
          ? "Login is switched off: OWNER_PASSWORD and STAFF_PASSWORD are the same. Set two different passwords on the server."
          : "Login is switched off: OWNER_PASSWORD and SESSION_SECRET must both be set on the server.",
    };
  }
  const db = await getDb();
  const ip = await clientIp();
  const locked = await lockedMinutes(db, ip);
  if (locked > 0) {
    return { ok: false, message: `Too many wrong attempts. Try again in ${locked} minute${locked === 1 ? "" : "s"}.` };
  }
  // The name is typed, or picked from hr's staff list with "Other" and free text as the fallback.
  const picked = data.get("name");
  const parsed = schema.safeParse({ name: picked === OTHER ? data.get("nameOther") : picked, password: data.get("password") });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0].message };

  // Both comparisons always run, owner first.
  const isOwner = passwordMatches(parsed.data.password, config.ownerPassword);
  const isStaff = config.staffPassword !== null && passwordMatches(parsed.data.password, config.staffPassword);
  const role: Role | null = isOwner ? "owner" : isStaff ? "staff" : null;
  if (!role) {
    await recordFailure(db, ip);
    const nowLocked = await lockedMinutes(db, ip);
    return {
      ok: false,
      message: nowLocked > 0 ? `Too many wrong attempts. Login is locked for ${nowLocked} minutes.` : "Wrong password. Check it and try again.",
    };
  }

  await clearFailures(db, ip);
  // Logging in here replaces a suite session on this app: the person asked for this login.
  if ((await cookies()).has(SUITE_SESSION_COOKIE)) await clearSuiteSession(suite);
  (await cookies()).set(SESSION_COOKIE, await createSessionToken({ role, name: parsed.data.name }, config.secret), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_HOURS * 60 * 60,
  });
  redirect(role === "owner" ? "/dashboard" : "/use");
}

export async function logout(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
  if (store.has(SUITE_SESSION_COOKIE)) await clearSuiteSession(suite);
  redirect("/login");
}
