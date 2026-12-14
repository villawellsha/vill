"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { passwordMatches } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { clearFailures, lockedMinutes, recordFailure } from "@/lib/lockout";
import { authConfig, createSessionToken, SESSION_COOKIE, SESSION_SECONDS } from "@/lib/session";
import type { ActionResult } from "@/lib/utils";

const schema = z.object({ password: z.string().min(1, "Enter the password.").max(200, "That password is too long.") });

async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown").slice(0, 64);
}

export async function login(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  const config = authConfig();
  if (!config.ready) {
    return { ok: false, message: `Admin login is switched off because ${config.missing.join(" and ")} ${config.missing.length === 1 ? "is" : "are"} not set on the server. Set both, then restart the app.` };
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
    maxAge: SESSION_SECONDS,
  });
  redirect("/admin");
}

export async function logout(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/admin/login");
}
