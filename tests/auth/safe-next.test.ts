import { describe, expect, it } from "vitest";
import { safeNext } from "@/lib/auth/safe-next";

describe("where to go after sign-in", () => {
  it("accepts a path on this site", () => {
    expect(safeNext("/account")).toBe("/account");
    expect(safeNext("/admin/users?q=ana")).toBe("/admin/users?q=ana");
  });

  it("refuses anything that could leave the site", () => {
    for (const value of [
      "https://evil.example",
      "//evil.example",
      "/\\evil.example",
      "\\\\evil.example",
      "javascript:alert(1)",
      "account",
      "/account\n//evil.example",
      "/%2F%2Fevil.example/..//",
      "",
      null,
      undefined,
      42,
    ]) {
      expect(safeNext(value), String(value)).toBeNull();
    }
  });

  it("refuses the sign-in pages themselves, so there is no loop", () => {
    expect(safeNext("/sign-in")).toBeNull();
    expect(safeNext("/sign-in?next=/account")).toBeNull();
    expect(safeNext("/auth/callback?code=x")).toBeNull();
  });
});
