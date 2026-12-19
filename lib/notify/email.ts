import { serverEnv, type ServerEnv } from "@/lib/env";

/**
 * The one place email leaves the system. notify() talks to this interface, so
 * the provider can be swapped. With EMAIL_API_KEY or EMAIL_FROM unset the
 * provider is "not configured": it sends nothing and says so, and the app
 * never reports an email as sent.
 */
export type EmailMessage = { to: string; subject: string; text: string };

export type EmailResult =
  | { ok: true; id: string | null }
  | { ok: false; reason: "not_configured" }
  | { ok: false; reason: "failed"; detail: string };

export interface EmailProvider {
  readonly name: string;
  readonly configured: boolean;
  /** Why email is off, in plain words; null when it is on. Never holds a secret. */
  readonly notConfiguredReason: string | null;
  send(message: EmailMessage): Promise<EmailResult>;
}

function notConfigured(reason: string): EmailProvider {
  return {
    name: "none",
    configured: false,
    notConfiguredReason: reason,
    async send() {
      return { ok: false, reason: "not_configured" };
    },
  };
}

/** Resend, over its HTTP API. */
function resend(apiKey: string, from: string, fetchImpl: typeof fetch): EmailProvider {
  return {
    name: "resend",
    configured: true,
    notConfiguredReason: null,
    async send(message) {
      const response = await fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from, to: [message.to], subject: message.subject, text: message.text }),
      });
      if (!response.ok) {
        // Only the status: the provider's error text can repeat the address.
        return { ok: false, reason: "failed", detail: `HTTP ${response.status}` };
      }
      const body = (await response.json().catch(() => null)) as { id?: unknown } | null;
      return { ok: true, id: typeof body?.id === "string" ? body.id : null };
    },
  };
}

export function emailProviderFrom(
  env: Pick<ServerEnv, "emailApiKey" | "emailFrom">,
  fetchImpl: typeof fetch = fetch,
): EmailProvider {
  if (!env.emailApiKey) return notConfigured("EMAIL_API_KEY is not set.");
  if (!env.emailFrom) return notConfigured("EMAIL_FROM is not set.");
  return resend(env.emailApiKey, env.emailFrom, fetchImpl);
}

export function getEmailProvider(): EmailProvider {
  return emailProviderFrom(serverEnv());
}
