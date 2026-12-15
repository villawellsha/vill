import "server-only";

import { filled } from "./content";
import { isRealDate } from "./dates";
import { readSuiteConfig } from "./suite/config";
import { suiteFetch } from "./suite/fetch";
import type { SuiteRuntime } from "./suite/types";

// The website's side of SPEC-07 section 6.1: three signed requests to the
// booking system. Everything here runs on the server only. SUITE_SECRET,
// SUITE_URL_BOOK and SUITE_BYPASS_BOOK must never be passed to a client
// component, and nothing a visitor typed is ever logged.

export type LiveSlot = { label: string; start: string; end: string; endsNextDay: boolean };

export type LivePackage = {
  code: string;
  name: string;
  summary: string;
  inclusions: string[];
  minGuests: number | null;
  maxGuests: number | null;
  /** "" when the booking system has no price for this package. */
  priceText: string;
  slots: LiveSlot[];
  bookUrl: string;
};

export type PackagesAnswer = { fetchedAt: string; packages: LivePackage[] };

export type DatePackage = { code: string; name: string; available: boolean; bookUrl: string | null };

export type Enquiry = {
  name: string;
  mobile: string;
  occasion: string;
  preferred_date: string | null;
  guests: number | null;
  message: string;
};

/**
 * Null when the link to the booking system is off (no address, or no usable
 * secret). Callers must then make no request at all.
 */
export function bookingRuntime(): SuiteRuntime | null {
  const config = readSuiteConfig("site");
  if (!config.urls.book || !config.secret) return null;
  return { config };
}

export function bookingConfigured(): boolean {
  return bookingRuntime() !== null;
}

function text(value: unknown, max = 500): string {
  if (typeof value !== "string") return "";
  const trimmed = value.trim();
  return filled(trimmed) ? trimmed.slice(0, max) : "";
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : null;
}

function webUrl(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function list(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

/**
 * Active packages, in the booking system's own order. Throws when it does not
 * answer or answers with something else, so the caller can keep an older copy.
 * A package with no name or no usable link is left out; an empty field stays
 * empty and is hidden on the page, never guessed.
 */
export async function fetchPackages(rt: SuiteRuntime): Promise<PackagesAnswer> {
  const result = await suiteFetch<unknown>(rt, "book", "/api/suite/packages");
  if (!result.ok) throw new Error(`The booking system did not answer the packages read (${result.reason}${result.status ? ` ${result.status}` : ""}).`);
  const raw = record(result.json).packages;
  if (!Array.isArray(raw)) throw new Error("The booking system's packages answer has an unexpected shape.");

  const packages: LivePackage[] = [];
  for (const item of raw.slice(0, 50)) {
    const p = record(item);
    const code = text(p.code, 60);
    const name = text(p.name, 120);
    const bookUrl = webUrl(p.book_url);
    if (!code || !name || !bookUrl) continue;
    const slots: LiveSlot[] = [];
    for (const entry of list(p.slots).slice(0, 12)) {
      const s = record(entry);
      const start = text(s.start, 5);
      const end = text(s.end, 5);
      if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) continue;
      slots.push({ label: text(s.label, 60), start, end, endsNextDay: s.ends_next_day === true });
    }
    packages.push({
      code,
      name,
      summary: text(p.summary),
      inclusions: list(p.inclusions)
        .slice(0, 20)
        .map((line) => text(line, 200))
        .filter(Boolean),
      minGuests: count(p.min_guests),
      maxGuests: count(p.max_guests),
      priceText: text(p.price_text, 80),
      slots,
      bookUrl,
    });
  }
  return { fetchedAt: new Date(Date.now()).toISOString(), packages };
}

/** Each package as free or not on one date, asked live. Null when the booking system does not answer. */
export async function fetchAvailability(rt: SuiteRuntime, date: string): Promise<DatePackage[] | null> {
  if (!isRealDate(date)) return null;
  const result = await suiteFetch<unknown>(rt, "book", `/api/suite/availability?date=${date}`);
  if (!result.ok) return null;
  const answer = record(result.json);
  if (answer.date !== date || !Array.isArray(answer.packages)) return null;
  const packages: DatePackage[] = [];
  for (const item of answer.packages.slice(0, 50)) {
    const p = record(item);
    const code = text(p.code, 60);
    const name = text(p.name, 120);
    if (!code || !name) continue;
    const available = p.available === true;
    packages.push({ code, name, available, bookUrl: available ? webUrl(p.book_url) : null });
  }
  return packages;
}

/** True only when the booking system accepted the enquiry. Logs the reason, never the enquiry. */
export async function postEnquiry(rt: SuiteRuntime, enquiry: Enquiry): Promise<boolean> {
  const body = JSON.stringify({
    name: enquiry.name,
    mobile: enquiry.mobile,
    occasion: enquiry.occasion,
    preferred_date: enquiry.preferred_date,
    guests: enquiry.guests,
    message: enquiry.message,
  });
  const result = await suiteFetch(rt, "book", "/api/suite/enquiries", { method: "POST", body });
  if (result.ok) return true;
  console.error(`Enquiry not accepted by the booking system: ${result.reason}${result.status ? ` ${result.status}` : ""}.`);
  return false;
}
