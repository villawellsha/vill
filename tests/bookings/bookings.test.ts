import { describe, expect, it } from "vitest";
import { APPLICATION_STATUSES, isLiveReservation, isOpenApplication } from "@/lib/bookings/constants";
import { PRIVATE_FILE_TYPES, isPrivatePath, privatePath } from "@/lib/storage/private-paths";

const OWNER = "11111111-1111-4111-8111-111111111111";
const FILE = "22222222-2222-4222-8222-222222222222";

describe("names of private files (SPEC §7)", () => {
  it("a file goes under the folder of the person it is about, with a new name and a known ending", () => {
    expect(privatePath(OWNER, "ids", FILE, "application/pdf")).toBe(`${OWNER}/ids/${FILE}.pdf`);
    expect(privatePath(OWNER, "contracts", FILE, "image/jpeg")).toBe(`${OWNER}/contracts/${FILE}.jpg`);
    expect(Object.values(PRIVATE_FILE_TYPES).sort()).toEqual(["jpg", "pdf", "png", "webp"]);
  });

  it("refuses a file type that is not accepted, and an id that is not one", () => {
    expect(() => privatePath(OWNER, "ids", FILE, "text/html")).toThrow(/not accepted/);
    expect(() => privatePath("../other", "ids", FILE, "image/png")).toThrow(/not valid/);
    expect(() => privatePath(OWNER, "ids", "passport scan", "image/png")).toThrow(/not valid/);
  });

  it("recognises only a name this app made, in the right folder, for the right person", () => {
    const path = `${OWNER}/ids/${FILE}.png`;
    expect(isPrivatePath(path, "ids")).toBe(true);
    expect(isPrivatePath(path, "ids", OWNER)).toBe(true);
    expect(isPrivatePath(path, "ids", FILE)).toBe(false);
    expect(isPrivatePath(path, "contracts")).toBe(false);
    for (const bad of [null, 7, "", `${OWNER}/ids/${FILE}.exe`, `${OWNER}/ids/${FILE}.png/more`, `${OWNER}/ids/../${FILE}.png`, `${OWNER}/ids/my id.png`, `/ids/${FILE}.png`]) {
      expect(isPrivatePath(bad, "ids"), String(bad)).toBe(false);
    }
  });
});

describe("what counts as open (rules 7, 13)", () => {
  it("rule 13: an application is open while submitted or under review", () => {
    expect(APPLICATION_STATUSES.filter(isOpenApplication)).toEqual(["submitted", "under_review"]);
  });

  it("rule 7: a hold is live while waiting for payment or active", () => {
    expect((["pending_payment", "active", "converted", "expired", "cancelled", "declined"] as const).filter(isLiveReservation)).toEqual(["pending_payment", "active"]);
  });
});
