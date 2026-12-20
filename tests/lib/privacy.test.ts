import { describe, expect, it } from "vitest";
import { isImpossibleListingPath } from "@/lib/auth/access";
import { ALWAYS_TRUE, noticeParagraphs, WHAT_IS_KEPT } from "@/lib/privacy";

/** Build step 24: the privacy notice page (SPEC §7, §11 item 14) and the 404 for an address that cannot be a listing. */

describe("the privacy notice", () => {
  it("the operator's text is split into paragraphs at blank lines; nothing supplied gives none", () => {
    expect(noticeParagraphs("  First line.\nSame paragraph.\r\n\r\n\n Second.  \n\n")).toEqual(["First line.\nSame paragraph.", "Second."]);
    expect(noticeParagraphs("")).toEqual([]);
    expect(noticeParagraphs("   \n \n")).toEqual([]);
    expect(noticeParagraphs(null)).toEqual([]);
    expect(noticeParagraphs(42)).toEqual([]);
  });

  it("the description of what is kept names no business, person, price or contact detail", () => {
    const text = [...WHAT_IS_KEPT.flatMap((item) => [item.when, item.what, item.who]), ...ALWAYS_TRUE].join(" ");
    expect(text).not.toMatch(/Triple R|₱|@|\+63|09\d{2}|https?:/);
    expect(WHAT_IS_KEPT.length).toBeGreaterThanOrEqual(5);
  });
});

describe("a listing address that cannot be a listing", () => {
  it("is one whose id is not an id; a well-formed id, and every other address, is left to its page", () => {
    for (const path of ["/listings/abc", "/listings/123/apply", "/listings/00000000-0000-0000-0000-00000000000", "/listings/%27%20or%201=1", "/listings/x/book"]) {
      expect(isImpossibleListingPath(path), path).toBe(true);
    }
    for (const path of ["/listings/3f2b8c1e-7a4d-4e5f-9b6a-1c2d3e4f5a6b", "/listings/3F2B8C1E-7A4D-4E5F-9B6A-1C2D3E4F5A6B/apply", "/listings", "/search", "/", "/admin/inventory/abc", "/areas/north-side"]) {
      expect(isImpossibleListingPath(path), path).toBe(false);
    }
  });
});
