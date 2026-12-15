import "server-only";
import { headers } from "next/headers";

/** The caller's address as the host reports it, for the login lockout. */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
}
