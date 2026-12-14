"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { LOGIN_MAX_FAILURES, LOGIN_WINDOW_MS, authConfigured, checkPassword } from "@/lib/auth";
import { clientIp, endSession, startSession } from "@/lib/auth-server";
import { hit, isLimited, reset } from "@/lib/ratelimit";

const schema = z.object({ password: z.string().min(1).max(200) });

export interface LoginState {
  error?: string;
}

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  if (!authConfigured()) {
    return { error: "Admin login is not set up. Set ADMIN_PASSWORD and SESSION_SECRET on the server." };
  }
  const ip = await clientIp();
  if (await isLimited("login", ip, LOGIN_MAX_FAILURES, LOGIN_WINDOW_MS)) {
    return { error: "Too many failed attempts. Try again in 15 minutes." };
  }
  const parsed = schema.safeParse({ password: formData.get("password") });
  if (!parsed.success || !checkPassword(parsed.data.password)) {
    await hit("login", ip);
    return { error: "Wrong password." };
  }
  await reset("login", ip);
  await startSession();
  redirect("/admin");
}

export async function logout(): Promise<void> {
  await endSession();
  redirect("/admin/login");
}
