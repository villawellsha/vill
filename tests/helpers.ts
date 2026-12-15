import { createHmac } from "node:crypto";
import { vi } from "vitest";

export const BOOK = "https://book.test";
export const SHEET = "https://sheet.test/hook";
export const SECRET = "test-secret-test-secret-test-secret-1234";

export type Call = { url: string; method: string; headers: Record<string, string>; body: string };
export type Answer = Response | Error | (() => Response | Promise<Response>);

export function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

/** Replaces the global fetch. `route` decides the answer per request; an Error is thrown as a network failure. */
export function stubFetch(route: (call: Call) => Answer) {
  const calls: Call[] = [];
  const impl = async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, key) => (headers[key] = value));
    const call: Call = {
      url: String(input),
      method: (init.method ?? "GET").toUpperCase(),
      headers,
      body: typeof init.body === "string" ? init.body : "",
    };
    calls.push(call);
    const answer = route(call);
    if (answer instanceof Error) throw answer;
    return typeof answer === "function" ? answer() : answer;
  };
  vi.stubGlobal("fetch", vi.fn(impl));
  return calls;
}

/** The signature SPEC-07 section 4.1 asks for, worked out here independently of lib/suite. */
export function expectedSignature(call: Call, secret = SECRET): string {
  const url = new URL(call.url);
  const text = `${call.headers["x-suite-timestamp"]}\n${call.method}\n${url.pathname}${url.search}\n${call.body}`;
  return createHmac("sha256", secret).update(text).digest("hex");
}

export function isSigned(call: Call): boolean {
  const age = Math.abs(Date.now() / 1000 - Number(call.headers["x-suite-timestamp"]));
  return call.headers["x-suite-app"] === "site" && age < 60 && call.headers["x-suite-signature"] === expectedSignature(call);
}

export const PACKAGES = {
  packages: [
    {
      code: "fra",
      name: "Function Room A",
      group: "celebrate",
      summary: "A private room for family occasions.",
      inclusions: ["Tables and chairs", "Sound system"],
      min_guests: 40,
      max_guests: 50,
      price_text: "₱10,000",
      slots: [
        { label: "Day", start: "08:00", end: "14:00", ends_next_day: false },
        { label: "Night", start: "16:00", end: "01:00", ends_next_day: true },
      ],
      book_url: "https://book.test/book?package=fra",
    },
    {
      code: "stay",
      name: "Overnight stay",
      group: "stay",
      summary: "",
      inclusions: [],
      min_guests: null,
      max_guests: null,
      price_text: "",
      slots: [],
      book_url: "https://book.test/book?package=stay",
    },
  ],
};

export function setEnv(values: Record<string, string | undefined>) {
  for (const key of ["SUITE_SECRET", "SUITE_URL_BOOK", "SUITE_BYPASS_BOOK", "SHEET_WEBHOOK_URL"]) {
    vi.stubEnv(key, values[key] ?? "");
  }
}
