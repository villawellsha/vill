"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { clearFailures, lockedMinutes, passwordMatches, recordFailure } from "@/lib/auth";
import { ACCESS_COOKIES } from "@/lib/access";
import { authConfig, createSessionToken, SESSION_COOKIE, SESSION_HOURS } from "@/lib/session";
import type { ActionResult } from "@/lib/utils";

const schema = z.object({ password: z.string().min(1, "Enter the password.").max(200) });

async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
}

export async function login(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  const config = authConfig();
  if (!config.ready) {
    return { ok: false, message: "Login is switched off: ADMIN_PASSWORD and SESSION_SECRET must both be set on the server." };
  }
  const ip = await clientIp();
  const locked = await lockedMinutes(ip);
  if (locked > 0) {
    return { ok: false, message: `Too many wrong attempts. Try again in ${locked} minute${locked === 1 ? "" : "s"}.` };
  }
  const parsed = schema.safeParse({ password: data.get("password") });
  if (!parsed.success) return { ok: false, message: parsed.error.issues[0].message };

  if (!passwordMatches(parsed.data.password, config.password)) {
    await recordFailure(ip);
    const nowLocked = await lockedMinutes(ip);
    return {
      ok: false,
      message: nowLocked > 0 ? `Too many wrong attempts. Login is locked for ${nowLocked} minutes.` : "Wrong password.",
    };
  }

  await clearFailures(ip);
  (await cookies()).set(SESSION_COOKIE, await createSessionToken(config.secret), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_HOURS * 60 * 60,
  });
  redirect("/dashboard");
}

export async function logout(): Promise<void> {
  const store = await cookies();
  store.delete(SESSION_COOKIE);
  // Also ends a session that came from the suite launcher, on this app only.
  store.delete(ACCESS_COOKIES.suite);
  redirect("/login");
}
