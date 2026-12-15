// SPEC-07 section 8, test 6 (enquiry), the date check, and test 15 for the actions.
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { BOOK, SECRET, SHEET, isSigned, json, setEnv, stubFetch, type Answer, type Call } from "./helpers";
import { checkDate, sendEnquiry, type DateCheckState, type EnquiryState } from "@/app/actions";

const IDLE: EnquiryState = { status: "idle" };
const VISITOR = { name: "Maria Santos", mobile: "0917 555 0199", occasion: "Birthday party", message: "Looking at a Saturday in January for my daughter." };

function form(extra: Record<string, string> = {}): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries({ ...VISITOR, page: "https://site.test/", ...extra })) data.set(key, value);
  return data;
}

function route(book: Answer | null, sheet: Answer | null) {
  return (call: Call): Answer => {
    if (call.url.startsWith(BOOK)) return book ?? new Error("book should not be called");
    if (call.url === SHEET) return sheet ?? new Error("sheet should not be called");
    return new Error(`unexpected request to ${call.url}`);
  };
}

const ok = () => json({ ok: true }, 201);
const sheetOk = () => new Response("ok", { status: 200 });
const fail = () => json({ error: "boom" }, 500);

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  logged = vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  // Never write a visitor's details to the server log.
  const text = JSON.stringify([logged.mock.calls, vi.mocked(console.log).mock.calls, vi.mocked(console.warn).mock.calls]);
  for (const secret of ["Maria", "Santos", "0917", "5550199", "daughter", SECRET]) expect(text).not.toContain(secret);
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("enquiry (test 6)", () => {
  const both = { SUITE_SECRET: SECRET, SUITE_URL_BOOK: BOOK, SHEET_WEBHOOK_URL: SHEET };

  test("accepted by the booking system and the sheet → success", async () => {
    setEnv(both);
    const calls = stubFetch(route(ok, sheetOk));
    const state = await sendEnquiry(IDLE, form({ preferred_date: "2027-01-09", guests: "45" }));
    expect(state).toEqual({ status: "success", firstName: "Maria", mobile: "0917 555 0199" });

    // The booking system first, then the sheet.
    expect(calls.map((c) => c.url)).toEqual([`${BOOK}/api/suite/enquiries`, SHEET]);
    expect(calls[0].method).toBe("POST");
    expect(isSigned(calls[0])).toBe(true);
    expect(JSON.parse(calls[0].body)).toEqual({
      name: "Maria Santos",
      mobile: "09175550199",
      occasion: "Birthday party",
      preferred_date: "2027-01-09",
      guests: 45,
      message: VISITOR.message,
    });
    // The sheet is not a suite app: it gets no signature.
    expect(calls[1].headers["x-suite-signature"]).toBeUndefined();
    const sheet = JSON.parse(calls[1].body);
    expect(sheet).toMatchObject({ name: "Maria Santos", mobile: "09175550199", occasion: "Birthday party", message: VISITOR.message, page: "https://site.test/" });
  });

  test("date and guest count left empty are sent as null", async () => {
    setEnv(both);
    const calls = stubFetch(route(ok, sheetOk));
    await sendEnquiry(IDLE, form());
    const body = JSON.parse(calls[0].body);
    expect(body.preferred_date).toBeNull();
    expect(body.guests).toBeNull();
    expect(Object.keys(body).sort()).toEqual(["guests", "message", "mobile", "name", "occasion", "preferred_date"]);
  });

  test("accepted by the booking system only → success", async () => {
    setEnv(both);
    const calls = stubFetch(route(ok, fail));
    expect((await sendEnquiry(IDLE, form())).status).toBe("success");
    expect(calls).toHaveLength(2);
  });

  test.each([
    ["answers 500", fail],
    ["rejects it (422)", () => json({ error: "rejected", reason: "no" }, 422)],
    ["cannot be reached", () => new Error("ECONNREFUSED")],
  ])("accepted by the sheet only (booking system %s) → success", async (_label, book) => {
    setEnv(both);
    const calls = stubFetch(route(book(), sheetOk));
    expect((await sendEnquiry(IDLE, form())).status).toBe("success");
    expect(calls).toHaveLength(2);
  });

  test("rejected by both → the honest error", async () => {
    setEnv(both);
    const calls = stubFetch(route(fail, fail));
    expect(await sendEnquiry(IDLE, form())).toEqual({ status: "error" });
    expect(calls).toHaveLength(2);
  });

  test("both unreachable → the honest error", async () => {
    setEnv(both);
    stubFetch(route(new Error("down"), new Error("down")));
    expect(await sendEnquiry(IDLE, form())).toEqual({ status: "error" });
  });

  test("only the booking system configured: success when it accepts, error when it does not", async () => {
    setEnv({ SUITE_SECRET: SECRET, SUITE_URL_BOOK: BOOK });
    let calls = stubFetch(route(ok, null));
    expect((await sendEnquiry(IDLE, form())).status).toBe("success");
    expect(calls).toHaveLength(1);
    calls = stubFetch(route(fail, null));
    expect(await sendEnquiry(IDLE, form())).toEqual({ status: "error" });
    expect(calls).toHaveLength(1);
  });

  test("only the sheet configured: behaves as before the link existed", async () => {
    setEnv({ SHEET_WEBHOOK_URL: SHEET });
    const calls = stubFetch(route(null, sheetOk));
    expect((await sendEnquiry(IDLE, form())).status).toBe("success");
    expect(calls.map((c) => c.url)).toEqual([SHEET]);
    expect(Object.keys(JSON.parse(calls[0].body)).sort()).toEqual(["message", "mobile", "name", "occasion", "page", "submittedAt"]);
  });

  test("neither configured → the honest error and no request (test 15)", async () => {
    setEnv({});
    const calls = stubFetch(route(null, null));
    expect(await sendEnquiry(IDLE, form())).toEqual({ status: "error" });
    expect(calls).toHaveLength(0);
  });

  test("a honeypot submission reaches neither, behind the normal thank-you", async () => {
    setEnv(both);
    const calls = stubFetch(route(null, null));
    expect((await sendEnquiry(IDLE, form({ company_website: "https://spam.example" }))).status).toBe("success");
    expect(calls).toHaveLength(0);
  });

  test("a submission sent too fast reaches neither", async () => {
    setEnv(both);
    const calls = stubFetch(route(null, null));
    expect((await sendEnquiry(IDLE, form({ started_at: String(Date.now() - 500) }))).status).toBe("success");
    expect(calls).toHaveLength(0);
  });

  test("an invalid form reaches neither", async () => {
    setEnv(both);
    const calls = stubFetch(route(null, null));
    expect((await sendEnquiry(IDLE, form({ mobile: "12345" }))).status).toBe("invalid");
    const bad = await sendEnquiry(IDLE, form({ preferred_date: "next week", guests: "-3" }));
    expect(bad).toMatchObject({ status: "invalid", errors: { preferred_date: expect.any(String), guests: expect.any(String) } });
    expect(calls).toHaveLength(0);
  });
});

describe("check your date", () => {
  const START: DateCheckState = { status: "idle" };
  const date = (value: string) => {
    const data = new FormData();
    data.set("date", value);
    return data;
  };
  const ANSWER = {
    date: "2027-01-09",
    packages: [
      { code: "fra", name: "Function Room A", available: true, book_url: "https://book.test/book?package=fra&date=2027-01-09" },
      { code: "frb", name: "Function Room B", available: false, book_url: "https://book.test/book?package=frb&date=2027-01-09" },
    ],
  };

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-15T02:00:00Z")); // 10:00 AM in Manila
  });
  afterEach(() => vi.useRealTimers());

  test("asks the booking system with a signed GET and returns each package", async () => {
    setEnv({ SUITE_SECRET: SECRET, SUITE_URL_BOOK: BOOK });
    const calls = stubFetch(() => json(ANSWER));
    const state = await checkDate(START, date("2027-01-09"));
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${BOOK}/api/suite/availability?date=2027-01-09`);
    expect(isSigned(calls[0])).toBe(true);
    expect(state).toEqual({
      status: "result",
      date: "2027-01-09",
      packages: [
        { code: "fra", name: "Function Room A", available: true, bookUrl: "https://book.test/book?package=fra&date=2027-01-09" },
        { code: "frb", name: "Function Room B", available: false, bookUrl: null },
      ],
    });
  });

  test.each([
    ["cannot be reached", () => new Error("down")],
    ["answers 500", () => json({ error: "x" }, 500)],
    ["answers for another date", () => json({ ...ANSWER, date: "2027-01-10" })],
    ["answers with the wrong shape", () => json({ ok: true })],
  ])("a calm 'could not check' when the booking system %s", async (_label, answer) => {
    setEnv({ SUITE_SECRET: SECRET, SUITE_URL_BOOK: BOOK });
    stubFetch(() => answer());
    expect(await checkDate(START, date("2027-01-09"))).toEqual({ status: "unavailable", date: "2027-01-09" });
  });

  test.each(["", "09/01/2027", "2027-02-30", "2026-12-14", "2027-01-09&x=1"])("the date %j is refused without a request", async (value) => {
    setEnv({ SUITE_SECRET: SECRET, SUITE_URL_BOOK: BOOK });
    const calls = stubFetch(() => json(ANSWER));
    expect((await checkDate(START, date(value))).status).toBe("invalid");
    expect(calls).toHaveLength(0);
  });

  test("today in Manila is allowed", async () => {
    setEnv({ SUITE_SECRET: SECRET, SUITE_URL_BOOK: BOOK });
    stubFetch(() => json({ date: "2026-12-15", packages: [] }));
    expect((await checkDate(START, date("2026-12-15"))).status).toBe("result");
  });

  test("with SUITE_URL_BOOK unset no request is made (test 15)", async () => {
    setEnv({});
    const calls = stubFetch(() => json(ANSWER));
    expect((await checkDate(START, date("2027-01-09"))).status).toBe("unavailable");
    expect(calls).toHaveLength(0);
  });
});
