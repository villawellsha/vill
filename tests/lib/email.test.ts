import { describe, expect, it, vi } from "vitest";
import { emailProviderFrom } from "@/lib/notify/email";

describe("email provider", () => {
  it("with no EMAIL_API_KEY: not configured, says why, and sends nothing", async () => {
    const fetchSpy = vi.fn();
    const provider = emailProviderFrom({ emailApiKey: null, emailFrom: "office@example.test" }, fetchSpy as unknown as typeof fetch);
    expect(provider.configured).toBe(false);
    expect(provider.notConfiguredReason).toMatch(/EMAIL_API_KEY/);
    expect(await provider.send({ to: "a@example.test", subject: "s", text: "t" })).toEqual({ ok: false, reason: "not_configured" });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("with a key but no EMAIL_FROM: still not configured", async () => {
    const provider = emailProviderFrom({ emailApiKey: "key", emailFrom: null });
    expect(provider.configured).toBe(false);
    expect(provider.notConfiguredReason).toMatch(/EMAIL_FROM/);
  });

  it("with both: posts one message to the provider with the key as a bearer token", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ id: "re_123" }), { status: 200 }));
    const provider = emailProviderFrom({ emailApiKey: "key_abc", emailFrom: "Triple R <office@example.test>" }, fetchSpy as unknown as typeof fetch);
    expect(provider.configured).toBe(true);
    const result = await provider.send({ to: "a@example.test", subject: "Subject", text: "Text" });
    expect(result).toEqual({ ok: true, id: "re_123" });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.resend.com/emails");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer key_abc");
    expect(JSON.parse(init.body as string)).toEqual({
      from: "Triple R <office@example.test>",
      to: ["a@example.test"],
      subject: "Subject",
      text: "Text",
    });
  });

  it("a refusal from the provider is a failure, not a success, and the detail holds no address", async () => {
    const fetchSpy = vi.fn(async () => new Response(JSON.stringify({ message: "bad a@example.test" }), { status: 422 }));
    const provider = emailProviderFrom({ emailApiKey: "key", emailFrom: "office@example.test" }, fetchSpy as unknown as typeof fetch);
    const result = await provider.send({ to: "a@example.test", subject: "s", text: "t" });
    expect(result).toEqual({ ok: false, reason: "failed", detail: "HTTP 422" });
  });
});
