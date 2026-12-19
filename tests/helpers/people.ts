import type { EmailMessage, EmailProvider } from "@/lib/notify/email";

/** An email provider that sends nothing and remembers what it was asked to send. */
export function fakeEmail(options: { configured?: boolean } = {}) {
  const sent: EmailMessage[] = [];
  const provider: EmailProvider = {
    name: "fake",
    configured: options.configured ?? true,
    notConfiguredReason: options.configured === false ? "EMAIL_API_KEY is not set." : null,
    async send(message) {
      if (options.configured === false) return { ok: false, reason: "not_configured" };
      sent.push(message);
      return { ok: true, id: "msg_test" };
    },
  };
  return { provider, sent };
}
