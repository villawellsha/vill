"use server";

import { refresh } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { siteUrl, supabaseConfigured } from "@/lib/env";
import { privilegedConfigured, privilegedSql } from "@/lib/db/privileged";
import { sendNotification } from "@/lib/notify";
import { createClient } from "@/lib/supabase/server";
import { homeFor } from "./access";
import { authErrorMessage } from "./errors";
import type { FormState } from "./form-state";
import { HR_ROLE_LABELS, ROLE_LABELS, isHrRole, isRole } from "./roles";
import { safeNext } from "./safe-next";
import { getViewer, requireAccess } from "./session";
import { SIGN_IN_BLOCKED_MESSAGE, signInBlocked, signInFailed, signInKeys, signInSucceeded } from "./sign-in-limit";
import {
  fieldErrors,
  profileSchema,
  resetRequestSchema,
  roleChangeSchema,
  signInSchema,
  signUpSchema,
  updatePasswordSchema,
} from "./validation";

const NOT_SET_UP: FormState = {
  ok: false,
  message: "Sign-in is not set up on this site yet. Nothing was sent.",
};

function text(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value : "";
}

export async function signUpAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const values = { full_name: text(formData, "full_name"), email: text(formData, "email") };
  const parsed = signUpSchema.safeParse({
    ...values,
    password: text(formData, "password"),
    consent: formData.get("consent") ?? undefined,
  });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error), values };
  if (!supabaseConfigured()) return { ...NOT_SET_UP, values };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      // Only the name is read by the database trigger; a role sent here is ignored.
      data: { full_name: parsed.data.full_name },
      emailRedirectTo: `${siteUrl()}/auth/callback?next=/account`,
    },
  });
  if (error) return { ok: false, message: authErrorMessage(error), values };
  if (data.session) redirect("/account");
  return {
    ok: true,
    message:
      "Almost done. We sent a message to your email address: open the link in it to confirm, then sign in.",
  };
}

export async function signInAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const values = { email: text(formData, "email") };
  const parsed = signInSchema.safeParse({ ...values, password: text(formData, "password") });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error), values };
  if (!supabaseConfigured()) return { ...NOT_SET_UP, values };

  // SPEC §7: the rate limit. It needs the server's own database connection;
  // where that is not set, or does not answer, the sign-in provider's own
  // limit is what remains, and a person is never locked out by our fault.
  const keys = signInKeys(parsed.data.email, (await headers()).get("x-forwarded-for"));
  const limit = async (run: (sql: ReturnType<typeof privilegedSql>) => Promise<boolean | void>) => {
    if (!privilegedConfigured()) return false;
    try {
      return (await run(privilegedSql())) === true;
    } catch {
      return false;
    }
  };
  if (await limit((sql) => signInBlocked(sql, keys))) return { ok: false, message: SIGN_IN_BLOCKED_MESSAGE, values };

  const supabase = await createClient();
  const { data, error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error || !data.user) {
    if (error?.code === "invalid_credentials") await limit((sql) => signInFailed(sql, keys));
    return { ok: false, message: authErrorMessage(error ?? {}), values };
  }
  await limit((sql) => signInSucceeded(sql, keys));

  const next = safeNext(text(formData, "next"));
  if (next) redirect(next);

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, hr_role")
    .eq("id", data.user.id)
    .maybeSingle();
  redirect(
    homeFor({
      role: isRole(profile?.role) ? profile.role : "tenant",
      hrRole: isHrRole(profile?.hr_role) ? profile.hr_role : "none",
    }),
  );
}

export async function signOutAction(): Promise<void> {
  if (supabaseConfigured()) {
    const supabase = await createClient();
    await supabase.auth.signOut();
  }
  redirect("/");
}

export async function requestResetAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const values = { email: text(formData, "email") };
  const parsed = resetRequestSchema.safeParse(values);
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error), values };
  if (!supabaseConfigured()) return { ...NOT_SET_UP, values };

  const supabase = await createClient();
  const { error } = await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${siteUrl()}/auth/callback?next=/update-password`,
  });
  if (error && (error.status === 429 || error.code?.startsWith("over_"))) {
    return { ok: false, message: authErrorMessage(error), values };
  }
  // The same answer whether or not the address has an account.
  return {
    ok: true,
    message: "If that address has an account, a message with a reset link is on its way. The link works once.",
  };
}

export async function updatePasswordAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const parsed = updatePasswordSchema.safeParse({
    password: text(formData, "password"),
    confirm: text(formData, "confirm"),
  });
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error) };
  await requireAccess("/update-password");

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) return { ok: false, message: authErrorMessage(error) };
  return { ok: true, message: "Your password was changed." };
}

export async function updateProfileAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const values = { full_name: text(formData, "full_name"), mobile: text(formData, "mobile") };
  const parsed = profileSchema.safeParse(values);
  if (!parsed.success) return { ok: false, errors: fieldErrors(parsed.error), values };
  const viewer = await requireAccess("/account");

  const supabase = await createClient();
  const { data, error } = await supabase
    .from("profiles")
    .update({ full_name: parsed.data.full_name, mobile: parsed.data.mobile })
    .eq("id", viewer.id)
    .select("id");
  if (error || !data || data.length === 0) {
    return { ok: false, message: "Your details were not saved. Try again.", values };
  }
  refresh();
  return { ok: true, message: "Your details were saved.", values: parsed.data };
}

/** Admin users screen. The database function is what checks the caller is an admin. */
export async function setRoleAction(_previous: FormState, formData: FormData): Promise<FormState> {
  const values = { role: text(formData, "role"), hr_role: text(formData, "hr_role") };
  const parsed = roleChangeSchema.safeParse({ user_id: text(formData, "user_id"), ...values });
  if (!parsed.success) return { ok: false, message: "Choose a role and an HR role from the lists.", values };
  const viewer = await getViewer();
  if (!viewer || viewer.role !== "admin") {
    return { ok: false, message: "Only an admin can change roles.", values };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("admin_set_role", {
    p_user_id: parsed.data.user_id,
    p_role: parsed.data.role,
    p_hr_role: parsed.data.hr_role,
  });
  if (error) {
    const known = [
      "Only an admin can change roles.",
      "Cannot remove the last admin. Make another person an admin first.",
      "No such person.",
    ].find((message) => error.message === message);
    return { ok: false, message: known ?? "The role was not changed. Try again.", values };
  }
  refresh();
  const changed = typeof data === "object" && data !== null && !Array.isArray(data) && data.changed === true;
  if (!changed) return { ok: true, message: "Nothing to change.", values };

  // Tell the person. The role is already saved; a notification that cannot be
  // written must not make the save look failed, so it is reported, not thrown.
  let told = false;
  if (privilegedConfigured()) {
    try {
      const hrPart = parsed.data.hr_role === "none" ? "" : ` Your HR role is ${HR_ROLE_LABELS[parsed.data.hr_role]}.`;
      await sendNotification({
        userId: parsed.data.user_id,
        kind: "profile.role_changed",
        title: "Your access was changed",
        body: `Your role is now ${ROLE_LABELS[parsed.data.role]}.${hrPart}`,
        link: "/account",
      });
      told = true;
    } catch {
      told = false;
    }
  }
  return {
    ok: true,
    message: told
      ? "Saved. The change is in the audit log and the person was notified."
      : "Saved. The change is in the audit log. The person was not notified: the notification could not be written.",
    values,
  };
}
