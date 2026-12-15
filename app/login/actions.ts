"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { roleForPassword } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { clearFailures, lockedMinutes, recordFailure } from "@/lib/lockout";
import { authConfig, createSessionToken, SESSION_COOKIE, SESSION_DAYS } from "@/lib/session";
import { SUITE_SESSION_COOKIE } from "@/lib/suite/session";
import type { ActionResult } from "@/lib/utils";

const schema = z.object({ password: z.string().min(1, "Enter the password.").max(200) });

async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
}

export async function login(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  const config = authConfig();
  if (!config.ready) return { ok: false, message: config.reason };

  const db = await getDb();
  const ip = await clientIp();
  const locked = await lockedMinutes(db, ip);
  if (locked > 0) {
    return { ok: false, message: `Too many wrong attempts. Try again in ${locked} minute${locked === 1 ? "" : "s"}.` };
  }
  const parsed = schema.safeParse({ password: data.get("password") });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0].message };

  const role = roleForPassword(parsed.data.password, config);
  if (!role) {
    await recordFailure(db, ip);
    const nowLocked = await lockedMinutes(db, ip);
    return { ok: false, message: nowLocked > 0 ? `Too many wrong attempts. Login is locked for ${nowLocked} minutes.` : "Wrong password." };
  }

  await clearFailures(db, ip);
  (await cookies()).set(SESSION_COOKIE, await createSessionToken(role, config.secret), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
  redirect("/");
}

export async function logout(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
  // Signed in through the launcher: that session ends here too, and the launcher is where to go next.
  const viaSuite = store.get(SUITE_SESSION_COOKIE)?.value;
  if (viaSuite) {
    store.delete(SUITE_SESSION_COOKIE);
    redirect("/suite");
  }
  redirect("/login");
}
