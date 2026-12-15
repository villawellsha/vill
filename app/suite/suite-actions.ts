"use server";

import { redirect } from "next/navigation";
import { getDb } from "@/lib/db";
import { clientIp } from "@/lib/request-ip";
import { suite } from "@/lib/suite-app";
import { attemptSuiteLogin } from "@/lib/suite-login";
import { clearSuiteSession, setSuiteSession } from "@/lib/suite/next";
import type { ActionResult } from "@/lib/utils";

/** The value of the name picker's "Other" option: the name is then taken from the free-text field. */
const OTHER = "__other__";

/** The launcher's sign-in: a name and one password. The password decides the role. */
export async function suiteLoginAction(_previous: ActionResult, data: FormData): Promise<ActionResult> {
  const picked = data.get("name");
  const name = typeof picked === "string" && picked !== "" && picked !== OTHER ? picked : data.get("other");
  const result = await attemptSuiteLogin(await getDb(), { ip: await clientIp(), name, password: data.get("password") });
  if (!result.ok) return result;
  await setSuiteSession(suite, { role: result.role, name: result.name });
  redirect("/suite");
}

/** Signs out of the suite on this app. (Each other app keeps its own cookie until it expires or is signed out there.) */
export async function suiteLogoutAction(): Promise<void> {
  await clearSuiteSession(suite);
  redirect("/suite");
}
